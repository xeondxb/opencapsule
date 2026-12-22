#!/bin/sh
# Status LED for the Apple AirPort Time Capsule A1470 (OpenCapsule).
# One front LED with two colours: amber:status (GPIO 10) and green:status (GPIO 11).
# Booting / failsafe / upgrade: amber; boot finished: green. Faults found later
# (fan, temperature, disk) are shown by a1470-fand (amber again).
A=/sys/class/leds/amber:status
G=/sys/class/leds/green:status

led_set() { # $1 dir, $2 trigger, [$3 brightness | $3 on-ms $4 off-ms]
	[ -d "$1" ] || return 0
	echo "$2" > "$1/trigger" 2>/dev/null
	case "$2" in
	none) echo "${3:-0}" > "$1/brightness" ;;
	timer) echo "$3" > "$1/delay_on"; echo "$4" > "$1/delay_off" ;;
	esac
}

set_state() {
	case "$1" in
	preinit|preinit_regular)
		led_set $G none 0; led_set $A timer 500 500 ;;
	failsafe)
		led_set $G none 0; led_set $A timer 100 100 ;;
	upgrade)
		led_set $G none 0; led_set $A timer 200 200 ;;
	done)
		led_set $A none 0; led_set $G none 1
		touch /tmp/.a1470-boot-done ;;
	esac
}
