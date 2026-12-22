package fault

import (
	"errors"
	"math/rand"
	"time"

	"github.com/dhruvjaink07/failsafe/internal/android/adb"
)

// AndroidInjector implements Injector interface for Android targets.
type AndroidInjector struct {
	adb *adb.Client
	pkg string // app package name
}

func NewAndroidInjector(adbClient *adb.Client, pkg string) *AndroidInjector {
	return &AndroidInjector{
		adb: adbClient,
		pkg: pkg,
	}
}

// Inject executes a fault based on config.
func (i *AndroidInjector) Inject(config FaultConfig) error {
	switch config.Type {
	case FaultKillApp:
		return i.adb.ForceStop(i.pkg)

	case FaultKillRepeated:
		repeats := 3
		if config.DurationSeconds > 0 {
			repeats = config.DurationSeconds / 2
			if repeats < 2 {
				repeats = 2
			}
			if repeats > 10 {
				repeats = 10
			}
		}
		for n := 0; n < repeats; n++ {
			if err := i.adb.ForceStop(i.pkg); err != nil {
				return err
			}
			time.Sleep(1 * time.Second)
		}
		return nil

	case FaultNetworkDisable:
		if err := i.adb.DisableWifi(); err != nil {
			return err
		}
		if err := i.adb.DisableData(); err != nil {
			_ = i.adb.EnableWifi()
			return err
		}
		return nil

	case FaultNetworkEnable:
		if err := i.adb.EnableWifi(); err != nil {
			return err
		}
		return i.adb.EnableData()

	case FaultNetworkFlaky:
		if err := i.adb.DisableWifi(); err != nil {
			return err
		}
		if err := i.adb.DisableData(); err != nil {
			_ = i.adb.EnableWifi()
			return err
		}
		defer func() {
			_ = i.adb.EnableWifi()
			_ = i.adb.EnableData()
		}()

		waitSeconds := 3
		if config.DurationSeconds > 0 {
			waitSeconds = config.DurationSeconds
		}
		time.Sleep(time.Duration(waitSeconds) * time.Second)
		return nil

	case FaultNetworkLatency:
		// shortcut: emulates latency via intensity-scaled wifi pulses; upgrade to emulator `network delay` / rooted `tc netem` for true packet delay
		return i.injectNetworkBursts(config, false)

	case FaultNetworkLoss:
		// shortcut: emulates packet loss via stochastic wifi+data drop bursts; upgrade to rooted `tc netem loss` for true packet loss
		return i.injectNetworkBursts(config, true)

	case FaultRevokeCamera:
		return i.adb.RevokePermission(i.pkg, "android.permission.CAMERA")

	case FaultRevokeStorage:
		if err := i.adb.RevokePermission(i.pkg, "android.permission.READ_EXTERNAL_STORAGE"); err != nil {
			return err
		}
		return i.adb.RevokePermission(i.pkg, "android.permission.WRITE_EXTERNAL_STORAGE")

	case FaultRevokeLocation:
		if err := i.adb.RevokePermission(i.pkg, "android.permission.ACCESS_FINE_LOCATION"); err != nil {
			return err
		}
		return i.adb.RevokePermission(i.pkg, "android.permission.ACCESS_COARSE_LOCATION")

	case FaultBackgroundApp:
		return i.adb.SendHome()

	case FaultForegroundApp:
		return i.adb.BringToForeground(i.pkg)

	case FaultClearData:
		return i.adb.ClearData(i.pkg)

	default:
		return errors.New("unknown fault type")
	}
}

func (i *AndroidInjector) injectNetworkBursts(config FaultConfig, dropData bool) error {
	total := config.DurationSeconds
	if total <= 0 {
		total = 4
	}
	intensity := config.Intensity
	if intensity <= 0 {
		intensity = 50
	}
	if intensity > 100 {
		intensity = 100
	}

	defer func() {
		_ = i.adb.EnableWifi()
		if dropData {
			_ = i.adb.EnableData()
		}
	}()

	deadline := time.Now().Add(time.Duration(total) * time.Second)
	for time.Now().Before(deadline) {
		shouldDrop := !dropData || rand.Intn(100) < intensity
		if shouldDrop {
			if err := i.adb.DisableWifi(); err != nil {
				return err
			}
			if dropData {
				_ = i.adb.DisableData()
			}
			offMs := 250 + intensity*10
			if rem := time.Until(deadline); rem < time.Duration(offMs)*time.Millisecond {
				time.Sleep(rem)
			} else {
				time.Sleep(time.Duration(offMs) * time.Millisecond)
			}
			_ = i.adb.EnableWifi()
			if dropData {
				_ = i.adb.EnableData()
			}
		}

		onMs := 400 + (100-intensity)*8
		if rem := time.Until(deadline); rem <= 0 {
			break
		} else if rem < time.Duration(onMs)*time.Millisecond {
			time.Sleep(rem)
		} else {
			time.Sleep(time.Duration(onMs) * time.Millisecond)
		}
	}
	return nil
}
