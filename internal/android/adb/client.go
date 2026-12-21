package adb

import (
	"fmt"
	"os/exec"
	"regexp"
	"strings"
	"time"
)

var (
	safeAndroidNameRe = regexp.MustCompile(`^[a-zA-Z0-9._-]+$`)
	safeActivityRe    = regexp.MustCompile(`^[a-zA-Z0-9._$]+$`)
	safeDumpsysArgRe  = regexp.MustCompile(`^[a-zA-Z0-9._ -]+$`)
)

func validateShellToken(label, val string, re *regexp.Regexp) error {
	if val == "" || !re.MatchString(val) {
		return fmt.Errorf("invalid %s: %q", label, val)
	}
	return nil
}

// Client represents a single ADB connection to a specific device/emulator
type Client struct {
	deviceID string // e.g. "emulator-5554"
	adbPath  string // full path to adb binary
}

// Constructor
func NewClient(deviceID string, adbPath string) *Client {
	return &Client{
		deviceID: deviceID,
		adbPath:  adbPath,
	}
}

//
// ---------------- CORE EXECUTION ----------------
//

// Exec runs a raw adb command
// Example: adb devices
func (c *Client) Exec(args ...string) (string, error) {
	cmd := exec.Command(c.adbPath, args...)

	// CombinedOutput captures stdout + stderr
	out, err := cmd.CombinedOutput()

	return string(out), err
}

// execWithDevice ensures command runs on specific device
// Example: adb -s emulator-5554 <command>
func (c *Client) execWithDevice(args ...string) (string, error) {
	fullArgs := append([]string{"-s", c.deviceID}, args...)
	return c.Exec(fullArgs...)
}

// Shell runs a command inside Android system
// Example: adb -s emulator shell "getprop"
func (c *Client) Shell(command string) (string, error) {
	return c.execWithDevice("shell", command)
}

//
// ---------------- ADB LIFECYCLE ----------------
//

// Start ADB server
func (c *Client) StartServer() error {
	_, err := c.Exec("start-server")
	return err
}

// Kill ADB server
func (c *Client) KillServer() error {
	_, err := c.Exec("kill-server")
	return err
}

//
// ---------------- DEVICE MANAGEMENT ----------------
//

// List connected devices
func (c *Client) Devices() (string, error) {
	return c.Exec("devices")
}

// Wait until emulator/device appears in adb list (bounded 60s timeout)
func (c *Client) WaitForDevice() {
	deadline := time.Now().Add(60 * time.Second)
	for time.Now().Before(deadline) {
		out, err := c.Devices()
		if err == nil && strings.Contains(out, c.deviceID) {
			return
		}
		time.Sleep(1 * time.Second)
	}
}

// Wait until Android OS is fully booted (bounded 180s timeout)
func (c *Client) WaitForBoot() {
	deadline := time.Now().Add(180 * time.Second)
	for time.Now().Before(deadline) {
		out, err := c.GetProp("sys.boot_completed")
		if err == nil && strings.TrimSpace(out) == "1" {
			return
		}
		time.Sleep(2 * time.Second)
	}
}

//
// ---------------- APP CONTROL ----------------
//

// Install APK on device
func (c *Client) Install(apkPath string) error {
	_, err := c.execWithDevice("install", "-r", apkPath)
	return err
}

// Launch app activity
// pkg: com.example.app
// activity: .MainActivity
func (c *Client) Launch(pkg, activity string) error {
	if err := validateShellToken("package", pkg, safeAndroidNameRe); err != nil {
		return err
	}
	if err := validateShellToken("activity", activity, safeActivityRe); err != nil {
		return err
	}
	cmd := "am start -n " + pkg + "/" + activity
	_, err := c.Shell(cmd)
	return err
}

// Force stop app (simulate crash/kill)
func (c *Client) ForceStop(pkg string) error {
	if err := validateShellToken("package", pkg, safeAndroidNameRe); err != nil {
		return err
	}
	_, err := c.Shell("am force-stop " + pkg)
	return err
}

// Clear app data (fresh state)
func (c *Client) ClearData(pkg string) error {
	if err := validateShellToken("package", pkg, safeAndroidNameRe); err != nil {
		return err
	}
	_, err := c.Shell("pm clear " + pkg)
	return err
}

// Revoke runtime permission for the app.
func (c *Client) RevokePermission(pkg, permission string) error {
	if err := validateShellToken("package", pkg, safeAndroidNameRe); err != nil {
		return err
	}
	if err := validateShellToken("permission", permission, safeAndroidNameRe); err != nil {
		return err
	}
	_, err := c.Shell("pm revoke " + pkg + " " + permission)
	return err
}

// Send app to background (home screen).
func (c *Client) SendHome() error {
	_, err := c.Shell("input keyevent KEYCODE_HOME")
	return err
}

// Bring app to foreground using launcher intent.
func (c *Client) BringToForeground(pkg string) error {
	if err := validateShellToken("package", pkg, safeAndroidNameRe); err != nil {
		return err
	}
	_, err := c.Shell("monkey -p " + pkg + " -c android.intent.category.LAUNCHER 1")
	return err
}

//
// ---------------- NETWORK CONTROL ----------------
//

// Disable WiFi
func (c *Client) DisableWifi() error {
	_, err := c.Shell("svc wifi disable")
	return err
}

// Enable WiFi
func (c *Client) EnableWifi() error {
	_, err := c.Shell("svc wifi enable")
	return err
}

// Disable mobile data
func (c *Client) DisableData() error {
	_, err := c.Shell("svc data disable")
	return err
}

// Enable mobile data
func (c *Client) EnableData() error {
	_, err := c.Shell("svc data enable")
	return err
}

//
// ---------------- SYSTEM / DEBUG ----------------
//

// Get system property (used for boot check)
func (c *Client) GetProp(key string) (string, error) {
	if err := validateShellToken("property", key, safeAndroidNameRe); err != nil {
		return "", err
	}
	return c.Shell("getprop " + key)
}

// Get full logs (used for crash detection)
func (c *Client) Logcat() (string, error) {
	return c.execWithDevice("logcat", "-d")
}

// Get system diagnostics
// Example: memory, activity, cpu
func (c *Client) Dumpsys(service string) (string, error) {
	if err := validateShellToken("dumpsys service", service, safeDumpsysArgRe); err != nil {
		return "", err
	}
	return c.Shell("dumpsys " + service)
}
