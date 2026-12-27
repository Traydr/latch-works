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

// Renames in one step on one volume, a folder whole. It never replaces (no MOVEFILE_REPLACE_EXISTING)
// and never copies (no MOVEFILE_COPY_ALLOWED). 0, or Windows' error.
uint32_t oriel_win_rename_new(const uint8_t *from, size_t from_length, const uint8_t *to, size_t to_length) {
    wchar_t *a = wide_path(from, from_length);
    wchar_t *b = a ? wide_path(to, to_length) : NULL;
    uint32_t error = (a && b && MoveFileExW(a, b, MOVEFILE_WRITE_THROUGH)) ? 0 : GetLastError();
    free(a);
    free(b);
    return error;
}

// Copies a file with its times, attributes and named streams to a name that must be free, and
// a symlink as itself. 0, or Windows' error; a copy that failed part of the way is removed.
uint32_t oriel_win_copy_new(const uint8_t *from, size_t from_length, const uint8_t *to, size_t to_length) {
    wchar_t *a = wide_path(from, from_length);
    wchar_t *b = a ? wide_path(to, to_length) : NULL;
    uint32_t error = (a && b && CopyFileExW(a, b, NULL, NULL, NULL, COPY_FILE_FAIL_IF_EXISTS | COPY_FILE_COPY_SYMLINK)) ? 0 : GetLastError();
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
