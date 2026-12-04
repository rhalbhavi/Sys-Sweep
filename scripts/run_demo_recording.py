#!/usr/bin/env python3
"""Record a 135-second Sys Sweep walkthrough in fullscreen Chrome.

Run from the project root after installing scripts/requirements-demo.txt.
This intentionally clicks Kill All for the live Kiro process group, so the
currently open Kiro windows will close during the recording.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path

from selenium import webdriver
from selenium.common.exceptions import WebDriverException
from selenium.webdriver import ActionChains
from selenium.webdriver.chrome.options import Options
from selenium.webdriver.common.by import By
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import WebDriverWait


PROJECT_ROOT = Path(__file__).resolve().parents[1]
DASHBOARD_URL = "http://127.0.0.1:8765/"
RECORDING_SECONDS = 135


class DemoRecording:
    def __init__(self, output: Path, chrome_binary: str | None = None):
        self.output = output.expanduser().resolve()
        self.chrome_binary = chrome_binary
        self.recorder: subprocess.Popen | None = None
        self.recorder_kind: str | None = None
        self.driver: webdriver.Chrome | None = None
        self.started_at: float | None = None
        self.failures: list[str] = []
        self.started_daemon: subprocess.Popen | None = None

    def log(self, message: str) -> None:
        elapsed = 0 if self.started_at is None else time.monotonic() - self.started_at
        print(f"[{elapsed:6.1f}s] {message}", flush=True)

    def wait_until(self, second: float) -> None:
        if self.started_at is None:
            return
        remaining = self.started_at + second - time.monotonic()
        if remaining > 0:
            time.sleep(remaining)

    def attempt(self, description: str, action) -> bool:
        self.log(description)
        try:
            action()
            return True
        except Exception as error:  # Keep the recording timeline running after a UI miss.
            message = f"{description}: {type(error).__name__}: {error}"
            self.failures.append(message)
            self.log(f"STEP MISSED — {message}")
            return False

    def api_json(self, path: str) -> dict:
        request = urllib.request.Request(
            f"{DASHBOARD_URL.rstrip('/')}{path}",
            headers={"Accept": "application/json", "Cache-Control": "no-store"},
        )
        with urllib.request.urlopen(request, timeout=3) as response:
            return json.loads(response.read().decode("utf-8"))

    @staticmethod
    def is_kiro_process(process: dict) -> bool:
        for field in ("executable_name", "name", "display_name"):
            value = str(process.get(field, "")).replace("\\", "/").split("/")[-1].lower()
            if value in {"kiro", "kiro-ide"} or value.startswith("kiro ("):
                return True
        return False

    def ensure_daemon(self) -> None:
        try:
            urllib.request.urlopen(DASHBOARD_URL, timeout=2).close()
            return
        except (urllib.error.URLError, TimeoutError):
            pass

        binary = PROJECT_ROOT / "daemon/target/debug/sys-sweep-daemon"
        if not binary.exists():
            cargo = shutil.which("cargo")
            if not cargo:
                raise RuntimeError("Cargo is required to build the local Sys Sweep daemon.")
            subprocess.run(
                [cargo, "build", "--manifest-path", str(PROJECT_ROOT / "daemon/Cargo.toml")],
                cwd=PROJECT_ROOT,
                check=True,
            )
        log_path = Path.home() / ".local/state/sys-sweep/selenium-demo-daemon.log"
        log_path.parent.mkdir(parents=True, exist_ok=True)
        log_file = log_path.open("ab")
        self.started_daemon = subprocess.Popen(
            [str(binary)], cwd=PROJECT_ROOT, stdout=log_file, stderr=subprocess.STDOUT
        )
        for _ in range(50):
            if self.started_daemon.poll() is not None:
                raise RuntimeError(f"Sys Sweep daemon exited; inspect {log_path}.")
            try:
                urllib.request.urlopen(DASHBOARD_URL, timeout=1).close()
                self.log("Started the Sys Sweep daemon.")
                return
            except (urllib.error.URLError, TimeoutError):
                time.sleep(0.2)
        raise RuntimeError(f"Sys Sweep daemon did not become ready; inspect {log_path}.")

    def preflight(self) -> None:
        if sys.platform != "linux":
            raise RuntimeError("This recording script uses Linux process monitoring and window controls.")
        wmctrl = shutil.which("wmctrl")
        if not wmctrl:
            raise RuntimeError("Install wmctrl so the script can show the Kiro window before Kill All.")
        windows = subprocess.run([wmctrl, "-l"], check=True, capture_output=True, text=True).stdout
        if not any("kiro" in line.lower() for line in windows.splitlines()):
            raise RuntimeError("A visible Kiro window is required for the requested Kiro Kill All scene.")

        self.ensure_daemon()
        payload = self.api_json("/api/v1/snapshot?search=kiro")
        kiro_processes = [p for p in payload.get("processes", []) if self.is_kiro_process(p)]
        identities = {
            (str(p.get("identity", {}).get("pid")), str(p.get("identity", {}).get("start_time_unix_secs")))
            for p in kiro_processes
        }
        if len(identities) < 2:
            raise RuntimeError(
                "Kill All requires at least two matching Kiro processes. The recording was not started."
            )

        if self.chrome_binary and not Path(self.chrome_binary).expanduser().exists():
            raise RuntimeError(f"Chrome binary does not exist: {self.chrome_binary}")
        if not (self.chrome_binary or self.find_chrome_binary()):
            raise RuntimeError("Chrome or Chromium was not found.")
        if os.environ.get("XDG_SESSION_TYPE", "").lower() == "wayland" and shutil.which("wf-recorder"):
            return
        if not os.environ.get("DISPLAY") or not shutil.which("ffmpeg"):
            raise RuntimeError("Screen recording needs wf-recorder on Wayland, or ffmpeg and DISPLAY on X11.")

    @staticmethod
    def find_chrome_binary() -> str | None:
        for name in ("google-chrome-stable", "google-chrome", "chromium", "chromium-browser"):
            binary = shutil.which(name)
            if binary:
                return binary
        return None

    def start_recorder(self) -> None:
        self.output.parent.mkdir(parents=True, exist_ok=True)
        if self.output.exists():
            raise FileExistsError(f"Refusing to overwrite recording: {self.output}")

        if os.environ.get("XDG_SESSION_TYPE", "").lower() == "wayland" and shutil.which("wf-recorder"):
            command = ["wf-recorder", "-f", str(self.output), "-c", "libx264", "-r", "30"]
            self.recorder_kind = "wf-recorder"
        else:
            size = "1920x1080"
            xrandr = shutil.which("xrandr")
            if xrandr:
                result = subprocess.run([xrandr, "--current"], capture_output=True, text=True)
                match = re.search(r"\b(\d{3,5}x\d{3,5})\b", result.stdout)
                if match:
                    size = match.group(1)
            command = [
                "ffmpeg", "-y", "-loglevel", "error", "-f", "x11grab", "-framerate", "30",
                "-video_size", size, "-i", f"{os.environ['DISPLAY']}+0,0",
                "-c:v", "libx264", "-preset", "ultrafast", "-crf", "22", "-pix_fmt", "yuv420p",
                str(self.output),
            ]
            self.recorder_kind = "ffmpeg"
        self.recorder = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        time.sleep(0.8)
        if self.recorder.poll() is not None:
            raise RuntimeError(f"Screen recorder failed to start using {self.recorder_kind}.")
        self.started_at = time.monotonic()
        self.log(f"Screen recording started: {self.output}")

    def start_browser(self) -> None:
        options = Options()
        binary = self.chrome_binary or self.find_chrome_binary()
        if binary:
            options.binary_location = binary
        for argument in (
            "--start-fullscreen",
            "--new-window",
            "--no-first-run",
            "--disable-session-crashed-bubble",
            "--disable-infobars",
            "--window-position=0,0",
        ):
            options.add_argument(argument)
        self.driver = webdriver.Chrome(options=options)
        self.driver.set_page_load_timeout(12)
        self.driver.implicitly_wait(0)
        self.driver.get(DASHBOARD_URL)
        self.driver.fullscreen_window()
        WebDriverWait(self.driver, 10).until(
            EC.presence_of_element_located((By.CSS_SELECTOR, "#root"))
        )
        self.log("Opened Sys Sweep in fullscreen Chrome.")

    def wait_for(self, condition, timeout: float = 5):
        if self.driver is None:
            raise RuntimeError("Chrome is not running.")
        return WebDriverWait(self.driver, timeout, poll_frequency=0.15).until(condition)

    def click_button(self, text: str, container=None, timeout: float = 4):
        root = container or self.driver

        def find_button(driver):
            for button in root.find_elements(By.CSS_SELECTOR, "button"):
                if button.is_displayed() and text.casefold() in button.text.strip().casefold() and button.is_enabled():
                    return button
            return False

        button = WebDriverWait(self.driver, timeout, poll_frequency=0.15).until(find_button)
        self.driver.execute_script("arguments[0].scrollIntoView({block:'center'});", button)
        button.click()
        return button

    def find_process_card(self, phrase: str, timeout: float = 5):
        phrase = phrase.casefold()

        def find_card(_driver):
            for card in self.driver.find_elements(By.CSS_SELECTOR, ".process-card"):
                if card.is_displayed() and phrase in card.text.casefold():
                    return card
            return False

        return WebDriverWait(self.driver, timeout, poll_frequency=0.15).until(find_card)

    def open_process(self, phrase: str):
        card = self.find_process_card(phrase)
        self.driver.execute_script("arguments[0].scrollIntoView({block:'center'});", card)
        ActionChains(self.driver).move_to_element(card).pause(0.5).perform()
        card.click()
        return WebDriverWait(self.driver, 4).until(
            EC.visibility_of_element_located((By.CSS_SELECTOR, ".alive-process-window"))
        )

    def close_process_popup(self) -> None:
        button = self.wait_for(EC.element_to_be_clickable((By.CSS_SELECTOR, "button[aria-label='Close process details']")), 3)
        button.click()

    def hover_first_live_card(self) -> None:
        card = self.wait_for(EC.visibility_of_element_located((By.CSS_SELECTOR, ".process-card")), 8)
        ActionChains(self.driver).move_to_element(card).pause(2.5).perform()

    def hover_chart_bar(self) -> None:
        self.click_button("BAR", timeout=3)
        group = self.wait_for(EC.visibility_of_element_located((By.CSS_SELECTOR, ".process-chart-bar-group")), 4)
        ActionChains(self.driver).move_to_element(group).pause(2).perform()

    def hover_scatter_dot(self) -> None:
        self.click_button("PLOT", timeout=3)
        canvas = self.wait_for(EC.presence_of_element_located((By.CSS_SELECTOR, ".process-chart-canvas canvas")), 4)
        point = self.driver.execute_script(
            """
            const canvas = arguments[0];
            const chart = window.Chart && Chart.getChart(canvas);
            if (!chart) return null;
            for (const dataset of chart.getSortedVisibleDatasetMetas()) {
              if (dataset.data.length) {
                const item = dataset.data[0];
                const p = item.getProps(['x','y'], true);
                return {x:p.x, y:p.y, width:canvas.width, height:canvas.height,
                  rectWidth:canvas.getBoundingClientRect().width,
                  rectHeight:canvas.getBoundingClientRect().height};
              }
            }
            return null;
            """,
            canvas,
        )
        if not point:
            raise RuntimeError("The scatterplot has no visible points to hover.")
        x = point["x"] * point["rectWidth"] / point["width"]
        y = point["y"] * point["rectHeight"] / point["height"]
        ActionChains(self.driver).move_to_element_with_offset(
            canvas, x - point["rectWidth"] / 2, y - point["rectHeight"] / 2
        ).pause(2).perform()

    def choose_filter(self, label: str) -> None:
        for button in self.driver.find_elements(By.CSS_SELECTOR, ".filter-option"):
            if button.is_displayed() and button.text.strip().casefold() == label.casefold():
                button.click()
                return
        raise RuntimeError(f"Toolbar filter {label!r} was not found.")

    def set_search(self, text: str) -> None:
        field = self.wait_for(EC.visibility_of_element_located((By.CSS_SELECTOR, "input[placeholder*='Search by process']")), 4)
        field.clear()
        if text:
            field.send_keys(text)
        time.sleep(1.2)

    def toggle_theme(self) -> None:
        self.wait_for(EC.element_to_be_clickable((By.CSS_SELECTOR, "button[title='Toggle Light/Dark Theme']")), 3).click()

    def show_and_close_kiro(self) -> None:
        wmctrl = shutil.which("wmctrl")
        subprocess.run([wmctrl, "-a", "Kiro"], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        time.sleep(3)
        subprocess.run([wmctrl, "-a", "Sys Sweep"], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        self.set_search("kiro")
        popup = self.open_process("kiro")
        kill_all = self.click_button("Kill all", container=popup, timeout=5)
        if "kiro" not in kill_all.text.casefold():
            raise RuntimeError("The Kiro Kill All action was not selected.")
        dialog = WebDriverWait(self.driver, 4).until(
            EC.visibility_of_element_located((By.CSS_SELECTOR, "#kill-all-confirmation-title"))
        ).find_element(By.XPATH, "ancestor::*[@role='dialog']")
        self.click_button("YES, KILL ALL", container=dialog, timeout=3)
        self.log("Confirmed Kill All for the live Kiro process group.")
        try:
            self.wait_for(
                lambda driver: not any(
                    card.is_displayed() and "kiro" in card.text.casefold()
                    for card in driver.find_elements(By.CSS_SELECTOR, ".process-card")
                ),
                timeout=12,
            )
        except Exception:
            self.log("Some Kiro cards remain visible while termination finishes; continuing the demo.")
        finally:
            self.set_search("")
            self.choose_filter("ALL")

    def explore_demo_card(self, name: str) -> None:
        card = self.find_process_card(name)
        ActionChains(self.driver).move_to_element(card).pause(0.7).perform()
        card.click()
        WebDriverWait(self.driver, 3).until(
            EC.visibility_of_element_located((By.CSS_SELECTOR, ".alive-process-window"))
        )
        time.sleep(0.6)
        self.close_process_popup()

    def confirm_demo_action(self, process_name: str, action: str, confirm: bool = True) -> None:
        popup = self.open_process(process_name)
        self.click_button(action, container=popup, timeout=3)
        if action.casefold().startswith("isolate"):
            field = self.wait_for(EC.visibility_of_element_located((By.ID, "demo-authorization-value")), 3)
            field.send_keys("recording demo")
            self.click_button("AUTHORIZE DEMO", timeout=3)
        else:
            dialog_selector = "#repair-confirmation-title" if "repair" in action.casefold() else "#kill-confirmation-title"
            title = WebDriverWait(self.driver, 3).until(
                EC.visibility_of_element_located((By.CSS_SELECTOR, dialog_selector))
            )
            dialog = title.find_element(By.XPATH, "ancestor::*[@role='dialog']")
            self.click_button("YES" if confirm else "NO", container=dialog, timeout=3)

    def stop_recorder(self) -> None:
        if not self.recorder or self.recorder.poll() is not None:
            return
        self.recorder.send_signal(signal.SIGINT)
        try:
            self.recorder.wait(timeout=8)
        except subprocess.TimeoutExpired:
            self.recorder.terminate()
            self.recorder.wait(timeout=3)

    def run(self) -> int:
        self.preflight()
        self.start_recorder()
        try:
            self.start_browser()

            self.wait_until(7)
            self.attempt("Click CONNECT and wait for live processes", lambda: self.click_button("CONNECT"))
            self.wait_until(14)
            self.attempt("Hover a live process card", self.hover_first_live_card)
            self.attempt("Open a live process popup", lambda: self.open_process(""))
            self.wait_until(19)
            self.attempt("Close the live process popup", self.close_process_popup)

            self.wait_until(22)
            self.attempt("Switch to BAR and hover a bar", self.hover_chart_bar)
            self.wait_until(28)
            self.attempt("Switch to PLOT and hover a scatter dot", self.hover_scatter_dot)
            self.wait_until(35)
            self.attempt("Filter to leaks", lambda: self.choose_filter("Leak"))
            self.wait_until(38)
            self.attempt("Restore all process statuses", lambda: self.choose_filter("ALL"))
            self.attempt("Search for Chrome", lambda: self.set_search("chrome"))
            self.wait_until(44)
            self.attempt("Return to all processes", lambda: self.set_search(""))
            self.attempt("Reset toolbar filters", lambda: self.choose_filter("ALL"))

            self.wait_until(48)
            self.attempt("Switch to light mode", self.toggle_theme)
            self.wait_until(52)
            self.attempt("Explore a live process in light mode", lambda: self.open_process(""))
            self.wait_until(55)
            self.attempt("Close process details in light mode", self.close_process_popup)
            self.attempt("Explore the plot in light mode", self.hover_scatter_dot)
            self.wait_until(68)  # Keep the dashboard visibly in light mode for at least 20 seconds.
            self.attempt("Return to dark mode", self.toggle_theme)

            self.wait_until(69)
            self.attempt("Bring the real Kiro window to the foreground", self.show_and_close_kiro)
            self.wait_until(91)
            self.attempt("Start demo mode", lambda: self.click_button("DEMO MODE"))
            self.wait_until(93)
            for demo_name in ("demo-unknown-updater", "demo-stale-worker", "demo-memory-worker", "demo-detached-worker"):
                self.attempt(f"Explore demo process {demo_name}", lambda name=demo_name: self.explore_demo_card(name))

            self.wait_until(103)
            self.attempt("Show and confirm Repair & Patch for the orphan demo", lambda: self.confirm_demo_action("demo-detached-worker", "Repair & Patch"))
            self.wait_until(109)
            self.attempt("Show demo authorization and isolate the rogue demo", lambda: self.confirm_demo_action("demo-unknown-updater", "Isolate"))
            self.wait_until(115)
            self.attempt("Show Kill confirmation and move the zombie demo to Crypt", lambda: self.confirm_demo_action("demo-stale-worker", "Kill"))
            self.wait_until(121)
            self.attempt("Show Kill confirmation and move the leaking demo to Crypt", lambda: self.confirm_demo_action("demo-memory-worker", "Kill"))

            self.wait_until(127)
            def show_dead_demo():
                card = WebDriverWait(self.driver, 4).until(
                    lambda driver: next((item for item in driver.find_elements(By.CSS_SELECTOR, ".dead-process-card")
                                         if "demo-stale-worker" in item.text.casefold()), False)
                )
                card.click()
                WebDriverWait(self.driver, 3).until(
                    EC.visibility_of_element_located((By.CSS_SELECTOR, ".dead-process-window"))
                )
                time.sleep(5)
                self.close_process_popup()
            self.attempt("Show the zombie demo in Crypt for five seconds", show_dead_demo)
        except (WebDriverException, RuntimeError) as error:
            self.failures.append(f"Recording flow stopped early: {type(error).__name__}: {error}")
            self.log(self.failures[-1])
        finally:
            self.wait_until(RECORDING_SECONDS)
            self.stop_recorder()
            if self.driver:
                try:
                    self.driver.quit()
                except WebDriverException:
                    pass
            if self.started_daemon and self.started_daemon.poll() is None:
                self.started_daemon.terminate()
                try:
                    self.started_daemon.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    self.started_daemon.kill()
            self.log(f"Recording complete: {self.output}")
            print(f"Video: {self.output}")
            if self.failures:
                print(f"Completed with {len(self.failures)} missed step(s); see messages above.", file=sys.stderr)
                return 1
        return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--output",
        type=Path,
        default=Path.home() / "Videos" / f"sys-sweep-demo-{datetime.now():%Y%m%d-%H%M%S}.mp4",
        help="MP4 destination (default: ~/Videos with a timestamp).",
    )
    parser.add_argument("--chrome-binary", help="Chrome/Chromium executable path, if not on PATH.")
    args = parser.parse_args()

    recording: DemoRecording | None = None
    try:
        recording = DemoRecording(args.output, args.chrome_binary)
        return recording.run()
    except Exception as error:
        if recording and recording.started_daemon and recording.started_daemon.poll() is None:
            recording.started_daemon.terminate()
            try:
                recording.started_daemon.wait(timeout=3)
            except subprocess.TimeoutExpired:
                recording.started_daemon.kill()
        print(f"Preflight failed; no recording was started: {type(error).__name__}: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
