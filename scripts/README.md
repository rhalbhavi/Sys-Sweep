# Sys Sweep demo recording

`run_demo_recording.py` records a 135-second (2:15) fullscreen Chrome walkthrough. It connects to the local daemon, explores live cards, charts, filters, search, and light mode, shows the real Kiro window, invokes **Kill All** for its related processes, then explores the simulated demo actions and Crypt.

The Kiro Kill All scene terminates the live Kiro process group and closes its windows, as requested. Save Kiro work before running the script. The demo Kill/Repair/Isolate steps operate only on simulated demo cards.

## Requirements

- Linux desktop session and Python 3
- Google Chrome or Chromium
- `wmctrl` to show Kiro and return to Chrome
- Either `wf-recorder` on Wayland or `ffmpeg` plus `DISPLAY` on X11
- Selenium Python package

Install Selenium and run from the repository root:

```bash
python3 -m pip install -r scripts/requirements-demo.txt
python3 scripts/run_demo_recording.py
```

The MP4 is saved to `~/Videos/sys-sweep-demo-<timestamp>.mp4` by default. Use `--output /path/to/demo.mp4` or `--chrome-binary /path/to/chrome` to override defaults. The script checks for a visible Kiro window and at least two matching Kiro processes before starting the recording.
