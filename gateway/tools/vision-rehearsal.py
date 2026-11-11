"""Fixed stdlib-only test worker. Has no model loader or inference entry point."""

import errno
import hashlib
import os
import socket
import sys
import time

# Check the OS boundary before installing the independent Python audit guard.
try:
    with socket.create_connection(("127.0.0.1", 9), timeout=0.5):
        sys.exit(76)
except OSError as error:
    if error.errno not in (errno.EPERM, errno.EACCES):
        sys.exit(76)


def block_network(event, _args):
    if event.startswith("socket."):
        os._exit(73)


sys.addaudithook(block_network)

mode, digest = sys.argv[1:]
with open("fixture.jpg", "rb") as fixture:
    image = fixture.read(1048577)
if not 0 < len(image) <= 1048576 or hashlib.sha256(image).hexdigest() != digest:
    sys.exit(74)

if mode == "network":
    socket.getaddrinfo("localhost", 9)
if mode == "write":
    try:
        open("unapproved.cache", "xb").close()
    except PermissionError:
        pass
    else:
        sys.exit(75)
if mode in ("timeout", "memory"):
    time.sleep(10)
if mode == "oversize":
    sys.stdout.buffer.write(b"x" * 65537)
elif mode == "invalid":
    print('{"version":1,"mainIngredientId":null,"ingredients":[],"inventedCalories":9}')
else:
    sys.stdout.buffer.write(sys.stdin.buffer.read(65537))
