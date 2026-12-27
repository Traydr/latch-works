// What the runtime asks of Windows that Blood cannot declare as it stands: atomics on an address,
// which are compiler intrinsics there, and file calls whose error has to be read before anything
// else runs on the thread. Only `sys.blood` names these.
#include <windows.h>
#include <psapi.h>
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
