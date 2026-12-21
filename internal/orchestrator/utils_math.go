package orchestrator

import (
	"math"
	"sort"
)

func percentile(data []int64, p int) int64 {
	if len(data) == 0 {
		return 0
	}
	cp := append([]int64(nil), data...)
	sort.Slice(cp, func(i, j int) bool {
		return cp[i] < cp[j]
	})

	index := (len(cp) - 1) * p / 100
	if index < 0 {
		index = 0
	}
	if index >= len(cp) {
		index = len(cp) - 1
	}
	return cp[index]
}

func stddev(data []int64, mean int64) float64 {
	if len(data) == 0 {
		return 0
	}
	var variance float64
	for _, v := range data {
		diff := float64(v - mean)
		variance += diff * diff
	}
	variance /= float64(len(data))
	return math.Sqrt(variance)
}

func meanInt64(data []int64) float64 {
	if len(data) == 0 {
		return 0
	}
	var sum int64
	for _, v := range data {
		sum += v
	}
	return float64(sum) / float64(len(data))
}

func jitter(data []int64) float64 {
	if len(data) < 2 {
		return 0
	}
	var total float64
	for i := 1; i < len(data); i++ {
		diff := data[i] - data[i-1]
		if diff < 0 {
			diff = -diff
		}
		total += float64(diff)
	}
	return total / float64(len(data)-1)
}

func safeDiv(a, b float64) float64 {
	if b == 0 {
		return 0
	}
	return a / b
}

func clamp(val float64, min float64, max float64) float64 {
	if val < min {
		return min
	}
	if val > max {
		return max
	}
	return val
}

func classify(score float64) string {
	if score < 40 {
		return "critical"
	}
	if score < 70 {
		return "degraded"
	}
	return "stable"
}
