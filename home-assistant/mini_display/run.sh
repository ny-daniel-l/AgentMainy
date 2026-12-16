#!/usr/bin/with-contenv bashio
# with-contenv: hands the add-on's SUPERVISOR_TOKEN to the script
# the self-check renders every page from made-up data to /share/mini_display/selftest and checks the
# panel writes against a file; it only logs a failure, the display starts anyway
python3 -u /display.py --selftest /share/mini_display/selftest || echo "selftest FAILED (the display starts anyway)"
exec python3 -u /display.py
