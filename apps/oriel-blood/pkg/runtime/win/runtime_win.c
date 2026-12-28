// What the runtime asks of Windows that Blood cannot declare as it stands: atomics on an address,
// which are compiler intrinsics there, and file calls whose error has to be read before anything
// else runs on the thread. Only `sys.blood` names these.
#define COBJMACROS
#include <windows.h>
#include <psapi.h>
#include <shobjidl.h>
#include <sherrors.h>
#include <stdint.h>
#include <stdlib.h>
#include <wchar.h>

// Both answer the value from before, with a full barrier.
uint32_t oriel_win_or(uint32_t mask, uint64_t at) {
    return (uint32_t)_InterlockedOr((volatile long *)(uintptr_t)at, (long)mask);
}

uint32_t oriel_win_and(uint32_t mask, uint64_t at) {
    return (uint32_t)_InterlockedAnd((volatile long *)(uintptr_t)at, (long)mask);
}

// Parks until the word at `at` is woken or no longer `seen`, for at most `ms`.
void oriel_win_wait(uint64_t at, uint32_t seen, uint32_t ms) {
    (void)WaitOnAddress((volatile void *)(uintptr_t)at, &seen, sizeof seen, ms);
}

void oriel_win_wake(uint64_t at) { WakeByAddressAll((void *)(uintptr_t)at); }

// Nanoseconds awake, as macOS's CLOCK_UPTIME_RAW: sleep does not count.
uint64_t oriel_win_uptime(void) {
    ULONGLONG ticks = 0;
    QueryUnbiasedInterruptTimePrecise(&ticks);
    return ticks * 100u;
}

// A UTF-8 path as the verbatim wide path every length of path opens with: `\\?\C:\...`. The caller
// frees it. NULL for one that is not full or not text, with the reason as the last error.
static wchar_t *wide_path(const uint8_t *utf8, size_t length) {
    if (length < 3 || length > 32000) { SetLastError(ERROR_BAD_PATHNAME); return NULL; }
    int units = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, (const char *)utf8, (int)length, NULL, 0);
    if (units <= 0) return NULL;
    // Room for the prefix of a share, which is the longest, and the NUL.
    wchar_t *plain = calloc((size_t)units + 1, sizeof *plain);
    wchar_t *whole = calloc((size_t)units + 9, sizeof *whole);
    if (!plain || !whole) { free(plain); free(whole); SetLastError(ERROR_OUTOFMEMORY); return NULL; }
    MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, (const char *)utf8, (int)length, plain, units);
    int bad = 0;
    for (int i = 0; i < units; i++) {
        if (plain[i] == L'/') plain[i] = L'\\';
        if (plain[i] == 0) bad = 1;
    }
    // A verbatim path is taken letter for letter, so `.` and `..` would be names in it.
    for (int i = 0; i < units; i++) {
        if (plain[i] != L'\\') continue;
        int j = i + 1;
        while (j < units && plain[j] == L'.') j++;
        if (j > i + 1 && j <= i + 3 && (j == units || plain[j] == L'\\')) bad = 1;
    }
    int drive = units >= 3 && plain[1] == L':' && plain[2] == L'\\';
    int share = plain[0] == L'\\' && plain[1] == L'\\' && plain[2] != L'?' && plain[2] != L'.';
    if (bad || !(drive || share)) { free(plain); free(whole); SetLastError(ERROR_BAD_PATHNAME); return NULL; }
    wcscpy(whole, drive ? L"\\\\?\\" : L"\\\\?\\UNC\\");
    wcscat(whole, drive ? plain : plain + 2);
    free(plain);
    return whole;
}

// Tidy's kill tests alone turn these on, through the two calls below; in the app both stay off.
// `test_at`: the process ends just before its change number so many, or never when 0.
// `test_disk`: a folder that no rename reaches into or out of, as if another disk were mounted there.
static volatile LONG64 test_at, test_count;
static wchar_t *test_disk;

void oriel_win_test_kill_at(uint64_t at) {
    test_count = 0;
    test_at = (LONG64)at;
}

// 0, or Windows' error. An empty path is no disk.
uint32_t oriel_win_test_disk(const uint8_t *path, size_t length) {
    free(test_disk);
    test_disk = NULL;
    if (!length) return 0;
    test_disk = wide_path(path, length);
    return test_disk ? 0 : GetLastError();
}

// One more change is about to be made, or has just been. The code is the one a kill by signal 9 leaves.
void oriel_win_test_point(void) {
    if (!test_at) return;
    DWORD error = GetLastError();
    if (InterlockedIncrement64(&test_count) == test_at) TerminateProcess(GetCurrentProcess(), 0xC0000009u);
    SetLastError(error);
}

static int on_test_disk(const wchar_t *path) {
    int length = (int)wcslen(test_disk);
    return CompareStringOrdinal(path, (int)wcsnlen(path, (size_t)length), test_disk, length, TRUE) == CSTR_EQUAL
        && (path[length] == L'\\' || path[length] == 0);
}

// Windows calls this once the copy's file is made, and again after each piece of it.
static DWORD CALLBACK test_copy_point(LARGE_INTEGER size, LARGE_INTEGER copied, LARGE_INTEGER stream_size, LARGE_INTEGER stream_copied,
                                      DWORD stream, DWORD why, HANDLE from, HANDLE to, LPVOID data) {
    (void)size, (void)copied, (void)stream_size, (void)stream_copied, (void)stream, (void)why, (void)from, (void)to, (void)data;
    oriel_win_test_point();
    return PROGRESS_CONTINUE;
}

// Renames in one step on one volume, a folder whole. It never replaces (no MOVEFILE_REPLACE_EXISTING)
// and never copies (no MOVEFILE_COPY_ALLOWED). 0, or Windows' error.
uint32_t oriel_win_rename_new(const uint8_t *from, size_t from_length, const uint8_t *to, size_t to_length) {
    wchar_t *a = wide_path(from, from_length);
    wchar_t *b = a ? wide_path(to, to_length) : NULL;
    uint32_t error;
    if (a && b && test_disk && on_test_disk(a) != on_test_disk(b)) {
        error = ERROR_NOT_SAME_DEVICE;
    } else {
        oriel_win_test_point();
        error = (a && b && MoveFileExW(a, b, MOVEFILE_WRITE_THROUGH)) ? 0 : GetLastError();
        oriel_win_test_point();
    }
    free(a);
    free(b);
    return error;
}

// Copies a file with its times, attributes and named streams to a name that must be free, and
// a symlink as itself. 0, or Windows' error; a copy that failed part of the way is removed.
uint32_t oriel_win_copy_new(const uint8_t *from, size_t from_length, const uint8_t *to, size_t to_length) {
    wchar_t *a = wide_path(from, from_length);
    wchar_t *b = a ? wide_path(to, to_length) : NULL;
    oriel_win_test_point();
    uint32_t error = (a && b && CopyFileExW(a, b, test_at ? test_copy_point : NULL, NULL, NULL, COPY_FILE_FAIL_IF_EXISTS | COPY_FILE_COPY_SYMLINK)) ? 0 : GetLastError();
    oriel_win_test_point();
    free(a);
    free(b);
    return error;
}

// 1 when the file has the read-only flag.
uint32_t oriel_win_is_read_only(const uint8_t *path, size_t length) {
    wchar_t *whole = wide_path(path, length);
    DWORD attributes = whole ? GetFileAttributesW(whole) : INVALID_FILE_ATTRIBUTES;
    free(whole);
    return attributes != INVALID_FILE_ATTRIBUTES && (attributes & FILE_ATTRIBUTE_READONLY) != 0;
}

// Sets or clears the read-only flag and leaves the other attributes. 0, or Windows' error.
uint32_t oriel_win_set_read_only(const uint8_t *path, size_t length, uint32_t on) {
    wchar_t *whole = wide_path(path, length);
    DWORD attributes = whole ? GetFileAttributesW(whole) : INVALID_FILE_ATTRIBUTES;
    uint32_t error = 0;
    if (attributes == INVALID_FILE_ATTRIBUTES) {
        error = GetLastError();
    } else {
        DWORD wanted = on ? attributes | FILE_ATTRIBUTE_READONLY : attributes & ~(DWORD)FILE_ATTRIBUTE_READONLY;
        oriel_win_test_point();
        // No attribute at all has a name of its own.
        error = SetFileAttributesW(whole, wanted ? wanted : FILE_ATTRIBUTE_NORMAL) ? 0 : GetLastError();
        oriel_win_test_point();
    }
    free(whole);
    return error;
}

// 1 when another program has the file open, or runs it, in a way that keeps it from being deleted. It
// opens the file as a deletion and as a change would, and does neither.
uint32_t oriel_win_in_use(const uint8_t *path, size_t length) {
    wchar_t *whole = wide_path(path, length);
    if (!whole) return 0;
    uint32_t in_use = 0;
    DWORD wanted[] = { DELETE, FILE_WRITE_DATA };
    for (int i = 0; i < 2 && !in_use; i++) {
        HANDLE file = CreateFileW(whole, wanted[i], FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL, OPEN_EXISTING, FILE_FLAG_OPEN_REPARSE_POINT, NULL);
        if (file != INVALID_HANDLE_VALUE) CloseHandle(file);
        else in_use = GetLastError() == ERROR_SHARING_VIOLATION;
    }
    free(whole);
    return in_use;
}

// The bytes this user may still write to the disk a folder is on. Answers 0 or Windows' error.
uint32_t oriel_win_free_space(const uint8_t *folder, size_t length, uint64_t *free_bytes) {
    wchar_t *whole = wide_path(folder, length);
    if (!whole) return GetLastError();
    ULARGE_INTEGER open = {0};
    uint32_t error = GetDiskFreeSpaceExW(whole, &open, NULL, NULL) ? 0 : GetLastError();
    *free_bytes = open.QuadPart;
    free(whole);
    return error;
}

// The Recycle Bin, through the shell's IFileOperation, which has no answer for "this would be deleted
// for good" but its progress sink. The sink lets one item through, the folder itself, and only while
// the shell means to recycle it. A folder the bin cannot take comes back file by file, to be deleted;
// each of those is refused, and a folder cannot go before what is in it. So the folder goes whole or
// not at all. A single file has no such second question: one larger than the bin is deleted with
// every answer a success, which is why `oriel_win_recycle` takes folders alone.
typedef struct {
    IFileOperationProgressSink face;
    LONG owners;
    int asked, refused, binned;
    HRESULT failed;
} RecycleSink;

static HRESULT STDMETHODCALLTYPE sink_query(IFileOperationProgressSink *self, REFIID wanted, void **out) {
    *out = NULL;
    if (!IsEqualIID(wanted, &IID_IUnknown) && !IsEqualIID(wanted, &IID_IFileOperationProgressSink)) return E_NOINTERFACE;
    *out = self;
    InterlockedIncrement(&((RecycleSink *)self)->owners);
    return S_OK;
}

static ULONG STDMETHODCALLTYPE sink_add(IFileOperationProgressSink *self) { return (ULONG)InterlockedIncrement(&((RecycleSink *)self)->owners); }

static ULONG STDMETHODCALLTYPE sink_release(IFileOperationProgressSink *self) {
    LONG left = InterlockedDecrement(&((RecycleSink *)self)->owners);
    if (!left) free(self);
    return (ULONG)left;
}

static HRESULT STDMETHODCALLTYPE sink_before_delete(IFileOperationProgressSink *self, DWORD flags, IShellItem *item) {
    (void)item;
    RecycleSink *sink = (RecycleSink *)self;
    if (!sink->asked++ && (flags & TSF_DELETE_RECYCLE_IF_POSSIBLE)) return S_OK;
    sink->refused = 1;
    return E_ABORT;
}

// `made` is the item in the bin; without one, nothing went there.
static HRESULT STDMETHODCALLTYPE sink_after_delete(IFileOperationProgressSink *self, DWORD flags, IShellItem *item, HRESULT result, IShellItem *made) {
    (void)flags, (void)item;
    RecycleSink *sink = (RecycleSink *)self;
    if (FAILED(result)) { if (!sink->failed) sink->failed = result; }
    else if (made) sink->binned = 1;
    return S_OK;
}

static HRESULT STDMETHODCALLTYPE sink_start(IFileOperationProgressSink *self) { (void)self; return S_OK; }
static HRESULT STDMETHODCALLTYPE sink_finish(IFileOperationProgressSink *self, HRESULT result) { (void)self, (void)result; return S_OK; }
static HRESULT STDMETHODCALLTYPE sink_progress(IFileOperationProgressSink *self, UINT total, UINT done) { (void)self, (void)total, (void)done; return S_OK; }

// A recycling never asks for these.
static HRESULT STDMETHODCALLTYPE sink_before_rename(IFileOperationProgressSink *self, DWORD flags, IShellItem *item, LPCWSTR name) {
    (void)self, (void)flags, (void)item, (void)name;
    return E_ABORT;
}
static HRESULT STDMETHODCALLTYPE sink_after_rename(IFileOperationProgressSink *self, DWORD flags, IShellItem *item, LPCWSTR name, HRESULT result, IShellItem *made) {
    (void)self, (void)flags, (void)item, (void)name, (void)result, (void)made;
    return S_OK;
}
static HRESULT STDMETHODCALLTYPE sink_before_put(IFileOperationProgressSink *self, DWORD flags, IShellItem *item, IShellItem *folder, LPCWSTR name) {
    (void)self, (void)flags, (void)item, (void)folder, (void)name;
    return E_ABORT;
}
static HRESULT STDMETHODCALLTYPE sink_after_put(IFileOperationProgressSink *self, DWORD flags, IShellItem *item, IShellItem *folder, LPCWSTR name, HRESULT result, IShellItem *made) {
    (void)self, (void)flags, (void)item, (void)folder, (void)name, (void)result, (void)made;
    return S_OK;
}
static HRESULT STDMETHODCALLTYPE sink_before_new(IFileOperationProgressSink *self, DWORD flags, IShellItem *folder, LPCWSTR name) {
    (void)self, (void)flags, (void)folder, (void)name;
    return E_ABORT;
}
static HRESULT STDMETHODCALLTYPE sink_after_new(IFileOperationProgressSink *self, DWORD flags, IShellItem *folder, LPCWSTR name, LPCWSTR model, DWORD attributes, HRESULT result, IShellItem *made) {
    (void)self, (void)flags, (void)folder, (void)name, (void)model, (void)attributes, (void)result, (void)made;
    return S_OK;
}

static IFileOperationProgressSinkVtbl sink_calls = {
    .QueryInterface = sink_query, .AddRef = sink_add, .Release = sink_release,
    .StartOperations = sink_start, .FinishOperations = sink_finish,
    .PreRenameItem = sink_before_rename, .PostRenameItem = sink_after_rename,
    .PreMoveItem = sink_before_put, .PostMoveItem = sink_after_put,
    .PreCopyItem = sink_before_put, .PostCopyItem = sink_after_put,
    .PreDeleteItem = sink_before_delete, .PostDeleteItem = sink_after_delete,
    .PreNewItem = sink_before_new, .PostNewItem = sink_after_new,
    .UpdateProgress = sink_progress, .ResetTimer = sink_start, .PauseTimer = sink_start, .ResumeTimer = sink_start,
};

static HRESULT recycle_with(IFileOperation *work, IShellItem *item, RecycleSink *sink) {
    HRESULT result = IFileOperation_SetOperationFlags(work, FOF_NO_UI | FOFX_ADDUNDORECORD | FOF_NOERRORUI | FOF_SILENT | FOFX_SHOWELEVATIONPROMPT | FOFX_RECYCLEONDELETE);
    if (SUCCEEDED(result)) result = IFileOperation_DeleteItem(work, item, &sink->face);
    if (FAILED(result)) return result;
    oriel_win_test_point();
    result = IFileOperation_PerformOperations(work);
    oriel_win_test_point();
    BOOL aborted = TRUE;
    HRESULT told = IFileOperation_GetAnyOperationsAborted(work, &aborted);
    // The sink's refusal ends the whole with E_ABORT, which says less.
    if (sink->refused) return COPYENGINE_E_RECYCLE_FORCE_NUKE;
    if (sink->failed) return sink->failed;
    if (FAILED(result)) return result;
    if (FAILED(told)) return told;
    if (aborted) return COPYENGINE_E_CANCELLED;
    return sink->binned ? S_OK : COPYENGINE_E_RECYCLE_UNKNOWN_ERROR;
}

typedef struct { const wchar_t *path; HRESULT result; } Recycling;

static DWORD WINAPI recycle_on_thread(LPVOID given) {
    Recycling *asked = given;
    asked->result = CoInitializeEx(NULL, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
    if (FAILED(asked->result)) return 0;
    IFileOperation *work = NULL;
    IShellItem *item = NULL;
    RecycleSink *sink = calloc(1, sizeof *sink);
    asked->result = sink ? CoCreateInstance(&CLSID_FileOperation, NULL, CLSCTX_ALL, &IID_IFileOperation, (void **)&work) : E_OUTOFMEMORY;
    if (sink) { sink->face.lpVtbl = &sink_calls; sink->owners = 1; }
    if (SUCCEEDED(asked->result)) asked->result = SHCreateItemFromParsingName(asked->path, NULL, &IID_IShellItem, (void **)&item);
    if (SUCCEEDED(asked->result)) asked->result = recycle_with(work, item, sink);
    if (item) IShellItem_Release(item);
    if (work) IFileOperation_Release(work);
    if (sink) sink_release(&sink->face);
    CoUninitialize();
    return 0;
}

// Moves a folder into the Recycle Bin whole, or leaves it whole. 0, or the HRESULT that says why not:
// COPYENGINE_E_RECYCLE_FORCE_NUKE when the bin would not have it and Windows would have deleted it.
uint32_t oriel_win_recycle(const uint8_t *path, size_t length) {
    wchar_t *whole = wide_path(path, length);
    if (!whole) return (uint32_t)HRESULT_FROM_WIN32(GetLastError());
    DWORD kind = GetFileAttributesW(whole);
    DWORD error = kind == INVALID_FILE_ATTRIBUTES ? GetLastError() : 0;
    // A link would go without a question for what is behind it.
    if (!error && (!(kind & FILE_ATTRIBUTE_DIRECTORY) || (kind & FILE_ATTRIBUTE_REPARSE_POINT))) error = ERROR_DIRECTORY;
    Recycling asked = { .result = HRESULT_FROM_WIN32(error) };
    if (!error) {
        // The shell takes no verbatim path, and any length of a plain one.
        int share = !wcsncmp(whole, L"\\\\?\\UNC\\", 8);
        if (share) whole[6] = L'\\';
        asked.path = whole + (share ? 6 : 4);
        // An apartment of its own: the caller's thread may be of another kind, and it only waits.
        HANDLE thread = CreateThread(NULL, 0, recycle_on_thread, &asked, 0, NULL);
        if (thread) {
            WaitForSingleObject(thread, INFINITE);
            CloseHandle(thread);
        } else {
            asked.result = HRESULT_FROM_WIN32(GetLastError());
        }
    }
    free(whole);
    return (uint32_t)asked.result;
}

// UTF-8 as wide text, or NULL. The caller frees it.
static wchar_t *wide_text(const uint8_t *utf8, size_t length) {
    if (length > 32000) return NULL;
    wchar_t *wide = calloc(length + 1, sizeof *wide);
    if (wide && length && !MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, (const char *)utf8, (int)length, wide, (int)length)) { free(wide); return NULL; }
    return wide;
}

// Shows Windows' folder dialog over the window `owner`, which takes no input until it is answered; the
// thread has to be that window's. `from` is where it opens, as Windows writes paths, or empty for where it
// was last. The folder chosen goes to `out` as UTF-8, and its length to `taken`. 0, or an HRESULT, which is
// that of ERROR_CANCELLED for Cancel.
uint32_t oriel_win_pick_folder(uint64_t owner, const uint8_t *title, size_t title_length, const uint8_t *button, size_t button_length,
                               const uint8_t *from, size_t from_length, uint8_t *out, size_t room, uint64_t *taken) {
    *taken = 0;
    HRESULT entered = CoInitializeEx(NULL, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
    if (FAILED(entered)) return (uint32_t)entered;
    wchar_t *words = wide_text(title, title_length), *verb = wide_text(button, button_length), *start = wide_text(from, from_length), *path = NULL;
    IFileOpenDialog *dialog = NULL;
    IShellItem *folder = NULL, *chosen = NULL;
    DWORD options = 0;
    HRESULT result = words && verb && start ? CoCreateInstance(&CLSID_FileOpenDialog, NULL, CLSCTX_INPROC_SERVER, &IID_IFileOpenDialog, (void **)&dialog) : E_INVALIDARG;
    if (SUCCEEDED(result)) result = IFileOpenDialog_GetOptions(dialog, &options);
    if (SUCCEEDED(result)) result = IFileOpenDialog_SetOptions(dialog, options | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_NOCHANGEDIR | FOS_PATHMUSTEXIST);
    if (SUCCEEDED(result)) result = IFileOpenDialog_SetTitle(dialog, words);
    if (SUCCEEDED(result)) result = IFileOpenDialog_SetOkButtonLabel(dialog, verb);
    // A folder that is gone or offline only leaves the dialog where it was last.
    if (SUCCEEDED(result) && from_length && SUCCEEDED(SHCreateItemFromParsingName(start, NULL, &IID_IShellItem, (void **)&folder))) (void)IFileOpenDialog_SetFolder(dialog, folder);
    if (SUCCEEDED(result)) result = IFileOpenDialog_Show(dialog, (HWND)(uintptr_t)owner);
    if (SUCCEEDED(result)) result = IFileOpenDialog_GetResult(dialog, &chosen);
    if (SUCCEEDED(result)) result = IShellItem_GetDisplayName(chosen, SIGDN_FILESYSPATH, &path);
    if (SUCCEEDED(result)) {
        int length = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, path, (int)wcslen(path), (char *)out, (int)room, NULL, NULL);
        if (length > 0) *taken = (uint64_t)length; else result = HRESULT_FROM_WIN32(GetLastError());
    }
    CoTaskMemFree(path);
    if (chosen) IShellItem_Release(chosen);
    if (folder) IShellItem_Release(folder);
    if (dialog) IFileOpenDialog_Release(dialog);
    free(start); free(verb); free(words);
    CoUninitialize();
    return (uint32_t)result;
}

// Windows' words for an HRESULT, as UTF-8 without a line's end. Their length, 0 when it has none.
uint64_t oriel_win_words(uint32_t code, uint8_t *out, size_t room) {
    wchar_t text[512];
    int length = (int)FormatMessageW(FORMAT_MESSAGE_FROM_SYSTEM | FORMAT_MESSAGE_IGNORE_INSERTS, NULL, code, 0, text, 512, NULL);
    while (length > 0 && text[length - 1] <= L' ') length--;
    return length > 0 ? (uint64_t)WideCharToMultiByte(CP_UTF8, 0, text, length, (char *)out, (int)room, NULL, NULL) : 0;
}

// The machine's memory in bytes, or 0.
uint64_t oriel_win_memory(void) {
    MEMORYSTATUSEX status = { .dwLength = sizeof status };
    return GlobalMemoryStatusEx(&status) ? status.ullTotalPhys : 0;
}

// The memory only this process uses, in bytes, or 0.
uint64_t oriel_win_private_bytes(void) {
    PROCESS_MEMORY_COUNTERS_EX counters = { .cb = sizeof counters };
    return K32GetProcessMemoryInfo(GetCurrentProcess(), (PROCESS_MEMORY_COUNTERS *)&counters, sizeof counters) ? counters.PrivateUsage : 0;
}

// Makes the process one with the shortcut that has this id, so that its window stands under it on the
// taskbar. An `HRESULT`.
uint32_t oriel_win_take_shortcut_id(const uint8_t *id, size_t length) {
    // Windows' own limit.
    wchar_t wide[129] = {0};
    if (!length || length > 128 || !MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, (const char *)id, (int)length, wide, 128)) return (uint32_t)E_INVALIDARG;
    return (uint32_t)SetCurrentProcessExplicitAppUserModelID(wide);
}
