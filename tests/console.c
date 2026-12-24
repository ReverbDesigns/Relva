// The Windows half of console.mjs: opens a console of its own, starts a command there, types into it, and says what stood on the screen afterwards.   console.exe "command" "what to type"
#include <windows.h>
#include <stdio.h>
int main(void) {
  HANDLE out = GetStdHandle(STD_OUTPUT_HANDLE); int n; wchar_t **a = CommandLineToArgvW(GetCommandLineW(), &n); if (n < 3) return 2;
  HANDLE keep; DuplicateHandle(GetCurrentProcess(), out, GetCurrentProcess(), &keep, 0, FALSE, DUPLICATE_SAME_ACCESS); FreeConsole(); if (!AllocConsole()) return 3;
  SECURITY_ATTRIBUTES all = { sizeof all, 0, TRUE }; HANDLE o = CreateFileW(L"CONOUT$", GENERIC_READ | GENERIC_WRITE, 3, &all, OPEN_EXISTING, 0, 0), i = CreateFileW(L"CONIN$", GENERIC_READ | GENERIC_WRITE, 3, &all, OPEN_EXISTING, 0, 0);
  SetConsoleOutputCP(437); SetConsoleCP(437); COORD size = { 100, 60 }; SetConsoleScreenBufferSize(o, size);
  for (wchar_t *c = a[2]; *c; c++) { INPUT_RECORD r[2] = { 0 }; DWORD k; for (int d = 0; d < 2; d++) { r[d].EventType = KEY_EVENT; r[d].Event.KeyEvent.bKeyDown = !d; r[d].Event.KeyEvent.wRepeatCount = 1; r[d].Event.KeyEvent.uChar.UnicodeChar = *c == '\n' ? '\r' : *c; if (*c == '\n') r[d].Event.KeyEvent.wVirtualKeyCode = VK_RETURN; } WriteConsoleInputW(i, r, 2, &k); }
  STARTUPINFOW s = { sizeof s }; s.dwFlags = STARTF_USESTDHANDLES; s.hStdInput = i; s.hStdOutput = s.hStdError = o; PROCESS_INFORMATION p; if (!CreateProcessW(0, a[1], 0, 0, TRUE, 0, 0, 0, &s, &p)) return 4;
  DWORD code = 0, got; if (WaitForSingleObject(p.hProcess, 60000)) { TerminateProcess(p.hProcess, 1); return 5; } GetExitCodeProcess(p.hProcess, &code);
  for (SHORT y = 0; y < 60; y++) { wchar_t line[101]; char b[400]; COORD at = { 0, y }; ReadConsoleOutputCharacterW(o, line, 100, at, &got); while (got && line[got - 1] == ' ') got--; if (!got) continue; int k = WideCharToMultiByte(CP_UTF8, 0, line, (int)got, b, 399, 0, 0); b[k++] = '\n'; WriteFile(keep, b, (DWORD)k, &got, 0); }
  char b[60]; int k = sprintf(b, "code %lu, page %u\n", code, GetConsoleOutputCP()); WriteFile(keep, b, (DWORD)k, &got, 0); return 0;
}
