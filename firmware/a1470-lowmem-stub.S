/*
 * Apple A1470 low-memory start stub (OpenCapsule, 2026-12-17).
 *
 * Why: Apple's CFE loads the image to 0x8C000000 (boot_config / airboot, fixed) and
 * jumps to its first byte. A multiplatform zImage takes PHYS_OFFSET = pc & 0xF8000000,
 * so it would run with PHYS_OFFSET = 0x88000000 and Linux ignores the RAM bank at
 * 0x0 below it (first boot: "Memory: .../131072K"). This stub copies the zImage that
 * follows it to 0x02000000 (bank 0, 32 MiB, above CFE at 0x00F00000 and far from the
 * decompressed kernel) and jumps there, so PHYS_OFFSET = 0 and both banks
 * (0x0 + 128M, 0x88000000 + 128M) are used.
 *
 * Register contract kept: r0-r3 are not touched (CFE: r0 = 0, r1 = machid,
 * r2 = 0x80200000; the appended DTB replaces r2 in the decompressor).
 * CFE launches with MMU and D-cache off (docs/stage4_build.md); the I-cache is
 * invalidated after the copy.
 */
	.arch	armv7-a
	.arm
	.text
	.global	_start
_start:
	adr	r4, payload		@ source: the zImage right after this stub
	ldr	r5, =0x02000000		@ destination in RAM bank 0
	mov	r8, r5
	ldr	r6, =0x00DFFF00		@ bytes to copy: CFE -max 0xE00000 minus the 256-byte stub
1:	ldmia	r4!, {r9, r10, r11, r12}
	stmia	r5!, {r9, r10, r11, r12}
	subs	r6, r6, #16
	bgt	1b
	dsb
	mov	r9, #0
	mcr	p15, 0, r9, c7, c5, 0	@ ICIALLU: invalidate the whole I-cache
	mcr	p15, 0, r9, c7, c5, 6	@ BPIALL: invalidate branch predictor
	dsb
	isb
	bx	r8
	.ltorg
	.balign	64
payload:
