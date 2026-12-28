// What the media package asks of Windows in place of dlopen, Grand Central Dispatch and the C library's
// `aligned_alloc`. Only `native.blood` names these.
#include <windows.h>
#include <malloc.h>
#include <stdint.h>
#include <stdlib.h>

static _Thread_local char said[512];

static void note_error(DWORD error) {
    wchar_t words[400];
    DWORD n = FormatMessageW(FORMAT_MESSAGE_FROM_SYSTEM | FORMAT_MESSAGE_IGNORE_INSERTS, NULL, error, 0, words, 399, NULL);
    while (n > 0 && words[n - 1] <= L' ') n--;
    int m = WideCharToMultiByte(CP_UTF8, 0, words, (int)n, said, sizeof said - 1, NULL, NULL);
    said[m > 0 ? m : 0] = 0;
}

// Loads the library at a full UTF-8 path, with the libraries beside it before any others. 0 when it
// can't, with the reason in `oriel_media_win_error`, and never a dialog.
uint64_t oriel_media_win_open(const char *path) {
    int units = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, path, -1, NULL, 0);
    wchar_t *wide = units > 0 ? calloc((size_t)units, sizeof *wide) : NULL;
    if (!wide) { note_error(ERROR_BAD_PATHNAME); return 0; }
    MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, path, -1, wide, units);
    for (int i = 0; i < units; i++) if (wide[i] == L'/') wide[i] = L'\\';
    DWORD before = 0;
    SetThreadErrorMode(SEM_FAILCRITICALERRORS | SEM_NOOPENFILEERRORBOX, &before);
    HMODULE module = LoadLibraryExW(wide, NULL, LOAD_WITH_ALTERED_SEARCH_PATH);
    if (!module) note_error(GetLastError());
    SetThreadErrorMode(before, NULL);
    free(wide);
    return (uint64_t)(uintptr_t)module;
}

const char *oriel_media_win_error(void) { return said; }

uint64_t oriel_media_win_symbol(uint64_t module, const char *name) {
    return (uint64_t)(uintptr_t)GetProcAddress((HMODULE)(uintptr_t)module, name);
}

// A library this process has already loaded, by its file name, or 0.
uint64_t oriel_media_win_loaded(const char *name) { return (uint64_t)(uintptr_t)GetModuleHandleA(name); }

uint64_t oriel_media_win_semaphore(void) { return (uint64_t)(uintptr_t)CreateSemaphoreW(NULL, 0, 0x7fffffff, NULL); }

static void signal_semaphore(void *semaphore) { (void)ReleaseSemaphore((HANDLE)semaphore, 1, NULL); }

void oriel_media_win_signal(uint64_t semaphore) { signal_semaphore((void *)(uintptr_t)semaphore); }

// The address of the function mpv calls from its own threads to signal one.
uint64_t oriel_media_win_signaller(void) { return (uint64_t)(uintptr_t)&signal_semaphore; }

// 0 once signalled, and 1 when `ms` pass first.
int32_t oriel_media_win_wait(uint64_t semaphore, uint32_t ms) {
    return WaitForSingleObject((HANDLE)(uintptr_t)semaphore, ms) == WAIT_OBJECT_0 ? 0 : 1;
}

void oriel_media_win_release(uint64_t semaphore) { CloseHandle((HANDLE)(uintptr_t)semaphore); }

uint64_t oriel_media_win_aligned_alloc(uint64_t alignment, uint64_t size) { return (uint64_t)(uintptr_t)_aligned_malloc(size, alignment); }

void oriel_media_win_aligned_free(uint64_t memory) { _aligned_free((void *)(uintptr_t)memory); }

void oriel_media_win_thread_priority(int32_t high) {
    SetThreadPriority(GetCurrentThread(), high ? THREAD_PRIORITY_HIGHEST : THREAD_PRIORITY_NORMAL);
}
