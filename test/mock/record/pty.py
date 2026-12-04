#!/usr/bin/env python3
# Runs a program in a terminal of its own and relays it: the standard input of this process is typed into the terminal, and what the
# program draws is written to the standard output. Used by record.mjs, whose input is a pipe. The query of the Program Status Protocol,
# ESC ] 7501 ; ? with BEL or ST, is answered with the same bytes, as the terminal of soksak answers it, so the program reports its state.
# The queries that a terminal answers are answered too: the cursor position, the primary attributes and the colors of the text and the
# background.
#   pty.py <columns> <rows> <program> [args...]
import fcntl, os, pty, re, select, struct, sys, termios

QUERY = re.compile(rb"\x1b\]7501;\?(\x07|\x1b\\)")
COLORS = {b"10": b"rgb:dddd/dddd/dddd", b"11": b"rgb:1e1e/1e1e/1e1e"}
COLOR = re.compile(rb"\x1b\](10|11);\?(\x07|\x1b\\)")

columns, rows = int(sys.argv[1]), int(sys.argv[2])
pid, master = pty.fork()
if pid == 0:
    os.execvp(sys.argv[3], sys.argv[3:])
os.write(2, f"pid {pid}\n".encode())
fcntl.ioctl(master, termios.TIOCSWINSZ, struct.pack("HHHH", rows, columns, 0, 0))
inputs = [master, 0]
while True:
    ready, _, _ = select.select(inputs, [], [])
    if master in ready:
        try:
            data = os.read(master, 65536)
        except OSError:
            break
        if not data:
            break
        for found in QUERY.finditer(data):
            os.write(master, found.group(0))
        for found in COLOR.finditer(data):
            os.write(master, b"\x1b]" + found.group(1) + b";" + COLORS[found.group(1)] + found.group(2))
        if b"\x1b[6n" in data:
            os.write(master, b"\x1b[1;1R")
        if b"\x1b[c" in data:
            os.write(master, b"\x1b[?62;22c")
        os.write(1, data)
    if 0 in ready:
        data = os.read(0, 65536)
        if not data:
            inputs.remove(0)
        else:
            os.write(master, data)
_, status = os.waitpid(pid, 0)
sys.exit(os.waitstatus_to_exitcode(status))
