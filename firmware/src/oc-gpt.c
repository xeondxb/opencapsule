/*
 * oc-gpt: minimal partition table writer for OpenCapsule (OpenCapsule, Phase 2).
 * The image has no partition tool (sfdisk needs ncurses, sgdisk libstdc++, parted is too big),
 * and the disk wizard must work from the board alone.
 *
 *   oc-gpt info  /dev/sdX                       print {"bytes":..,"sector":..,"sectors":..}
 *   oc-gpt write /dev/sdX gpt|mbr SPEC...      erase old tables and write a new one
 *     SPEC = <size_mib>:<type>:<name>   size 0 = the rest of the disk (last spec only)
 *     type = linux | swap | fat | exfat
 *
 * Safety: whole SATA/USB disks only (/dev/sd[a-z]); refuses when any partition of the disk is
 * mounted or used as swap; opens the disk with O_EXCL (the kernel refuses it while in use).
 * Before writing, the first and last MiB of the disk and the first MiB of each new partition are
 * zeroed, so no old file system or partition table signature is left behind.
 * Partitions start on 1 MiB boundaries. MBR is only allowed below 2 TiB.
 * Exit 0 ok, 1 usage/refused, 2 I/O error.
 */
#include <errno.h>
#include <fcntl.h>
#include <linux/fs.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <unistd.h>

#define MIB (1024ULL * 1024ULL)
#define NENT 128
#define ESZ 128
#define MAXP 8

struct part { uint64_t mib; int type; char name[36]; uint64_t first, last; };
enum { T_LINUX, T_SWAP, T_FAT, T_EXFAT };
static const char *type_guid[] = {
	"0FC63DAF-8483-4772-8E79-3D69D8477DE4", /* Linux file system */
	"0657FD6D-A4AB-43C4-84E5-0933C84B4F4F", /* Linux swap */
	"EBD0A0A2-B9E5-4433-87C0-68B6B72699C7", /* basic data (FAT) */
	"EBD0A0A2-B9E5-4433-87C0-68B6B72699C7", /* basic data (exFAT) */
};
static const uint8_t mbr_type[] = { 0x83, 0x82, 0x0c, 0x07 };

static uint32_t crc_table[256];
static void crc_init(void)
{
	for (uint32_t i = 0; i < 256; i++) {
		uint32_t c = i;
		for (int k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320u ^ (c >> 1) : c >> 1;
		crc_table[i] = c;
	}
}
static uint32_t crc32(const uint8_t *p, size_t n)
{
	uint32_t c = 0xFFFFFFFFu;
	while (n--) c = crc_table[(c ^ *p++) & 0xff] ^ (c >> 8);
	return c ^ 0xFFFFFFFFu;
}
static void le16(uint8_t *p, uint16_t v) { p[0] = v; p[1] = v >> 8; }
static void le32(uint8_t *p, uint32_t v) { for (int i = 0; i < 4; i++) p[i] = v >> (8 * i); }
static void le64(uint8_t *p, uint64_t v) { for (int i = 0; i < 8; i++) p[i] = v >> (8 * i); }

static int hexv(char c) { return c >= '0' && c <= '9' ? c - '0' : (c | 32) - 'a' + 10; }
static void guid_parse(const char *s, uint8_t *g) /* text -> GPT mixed-endian bytes */
{
	uint8_t b[16]; int n = 0;
	for (; *s && n < 16; s++) { if (*s == '-') continue; b[n++] = hexv(s[0]) << 4 | hexv(s[1]); s++; }
	g[0] = b[3]; g[1] = b[2]; g[2] = b[1]; g[3] = b[0]; g[4] = b[5]; g[5] = b[4]; g[6] = b[7]; g[7] = b[6];
	memcpy(g + 8, b + 8, 8);
}
static int rnd(uint8_t *p, size_t n)
{
	int fd = open("/dev/urandom", O_RDONLY);
	if (fd < 0 || read(fd, p, n) != (ssize_t)n) { if (fd >= 0) close(fd); return -1; }
	close(fd); return 0;
}
static int guid_random(uint8_t *g)
{
	if (rnd(g, 16)) return -1;
	g[7] = (g[7] & 0x0f) | 0x40; g[8] = (g[8] & 0x3f) | 0x80; /* version 4, variant 1 */
	return 0;
}

static int in_use(const char *dev) /* any partition of dev mounted or swap? */
{
	const char *files[] = { "/proc/mounts", "/proc/swaps" };
	char line[512]; size_t l = strlen(dev);
	for (int f = 0; f < 2; f++) {
		FILE *fp = fopen(files[f], "r");
		if (!fp) return 1;
		while (fgets(line, sizeof line, fp))
			if (!strncmp(line, dev, l)) { fclose(fp); return 1; }
		fclose(fp);
	}
	return 0;
}

static int wr(int fd, const void *buf, size_t n, uint64_t off)
{
	const uint8_t *p = buf;
	while (n) {
		ssize_t w = pwrite(fd, p, n, off);
		if (w <= 0) { if (w < 0 && errno == EINTR) continue; return -1; }
		p += w; n -= w; off += w;
	}
	return 0;
}
static int zero(int fd, uint64_t off, uint64_t len)
{
	static uint8_t z[MIB];
	while (len) { size_t n = len > MIB ? MIB : len; if (wr(fd, z, n, off)) return -1; off += n; len -= n; }
	return 0;
}

static int devcheck(const char *dev)
{
#ifdef OC_GPT_TEST /* PC tests on an image file only, never in the box build */
	if (dev) return 1;
#endif
	return !strncmp(dev, "/dev/sd", 7) && dev[7] >= 'a' && dev[7] <= 'z' && dev[8] == 0;
}

static int geometry(int fd, uint64_t *bytes, uint32_t *ss)
{
	int s = 0;
#ifdef OC_GPT_TEST
	off_t e = lseek(fd, 0, SEEK_END);
	if (e > 0) { *bytes = e; *ss = getenv("OC_GPT_SS") ? atoi(getenv("OC_GPT_SS")) : 512; return 0; }
#endif
	if (ioctl(fd, BLKGETSIZE64, bytes) || ioctl(fd, BLKSSZGET, &s) || s < 512) return -1;
	*ss = s; return 0;
}

static int parse_spec(const char *s, struct part *p)
{
	char t[16]; int n = 0;
	memset(p, 0, sizeof *p);
	if (sscanf(s, "%llu:%15[a-z]:%n", (unsigned long long *)&p->mib, t, &n) < 2 || n == 0) return -1;
	if (!strcmp(t, "linux")) p->type = T_LINUX;
	else if (!strcmp(t, "swap")) p->type = T_SWAP;
	else if (!strcmp(t, "fat")) p->type = T_FAT;
	else if (!strcmp(t, "exfat")) p->type = T_EXFAT;
	else return -1;
	if (strlen(s + n) > 35) return -1;
	for (const char *c = s + n; *c; c++) if (*c < 0x20 || *c > 0x7e) return -1;
	strcpy(p->name, s + n);
	return 0;
}

int main(int argc, char **argv)
{
	struct part pt[MAXP]; int np = 0, fd, gpt;
	uint64_t bytes; uint32_t ss;

	crc_init();
	if (argc == 3 && !strcmp(argv[1], "info")) {
		if (!devcheck(argv[2])) { fprintf(stderr, "error: not a whole disk\n"); return 1; }
		if ((fd = open(argv[2], O_RDONLY)) < 0 || geometry(fd, &bytes, &ss)) { perror(argv[2]); return 2; }
		printf("{\"bytes\":%llu,\"sector\":%u,\"sectors\":%llu}\n", (unsigned long long)bytes, ss,
		       (unsigned long long)(bytes / ss));
		return 0;
	}
	if (argc < 5 || strcmp(argv[1], "write") || (strcmp(argv[3], "gpt") && strcmp(argv[3], "mbr"))) {
		fprintf(stderr, "usage: oc-gpt info DISK | oc-gpt write DISK gpt|mbr SIZE_MIB:TYPE:NAME...\n");
		return 1;
	}
	const char *dev = argv[2]; gpt = !strcmp(argv[3], "gpt");
	if (!devcheck(dev)) { fprintf(stderr, "error: not a whole disk: %s\n", dev); return 1; }
	for (int i = 4; i < argc; i++) {
		if (np == MAXP || parse_spec(argv[i], &pt[np])) { fprintf(stderr, "error: bad partition: %s\n", argv[i]); return 1; }
		if (pt[np].mib == 0 && i != argc - 1) { fprintf(stderr, "error: size 0 only for the last partition\n"); return 1; }
		np++;
	}
	if (!gpt && np != 1) { fprintf(stderr, "error: mbr: one partition only\n"); return 1; }
	if (in_use(dev)) { fprintf(stderr, "error: %s is in use (mounted or swap)\n", dev); return 1; }
	if ((fd = open(dev, O_RDWR | O_EXCL)) < 0) { fprintf(stderr, "error: cannot open %s: %s\n", dev, strerror(errno)); return 1; }
	if (geometry(fd, &bytes, &ss)) { fprintf(stderr, "error: cannot read disk size\n"); return 2; }

	uint64_t ns = bytes / ss, spm = MIB / ss;
	uint64_t esec = (NENT * ESZ + ss - 1) / ss;           /* sectors of the entry array */
	uint64_t last_usable = gpt ? ns - 2 - esec : ns - 1;
	uint64_t end_mib = (last_usable + 1) / spm;           /* partitions end on a MiB boundary */
	if (!gpt && ns > 0xFFFFFFFFull) { fprintf(stderr, "error: mbr is limited to 2 TiB, use gpt\n"); return 1; }
	uint64_t at = 1;                                      /* MiB */
	for (int i = 0; i < np; i++) {
		uint64_t m = pt[i].mib ? pt[i].mib : (end_mib > at ? end_mib - at : 0);
		if (m == 0 || at + m > end_mib) { fprintf(stderr, "error: partitions do not fit on the disk\n"); return 1; }
		pt[i].first = at * spm; pt[i].last = (at + m) * spm - 1; at += m;
	}

	/* wipe: start and end of the disk, start of each new partition */
	if (zero(fd, 0, MIB) || zero(fd, bytes - MIB, MIB)) goto ioerr;
	for (int i = 0; i < np; i++) if (zero(fd, pt[i].first * ss, MIB)) goto ioerr;

	uint8_t *s0 = calloc(1, ss);
	if (!s0) goto ioerr;
	if (gpt) {
		uint8_t *ent = calloc(esec, ss), *hdr = calloc(1, ss), dg[16];
		if (!ent || !hdr || guid_random(dg)) goto ioerr;
		for (int i = 0; i < np; i++) {
			uint8_t *e = ent + i * ESZ;
			guid_parse(type_guid[pt[i].type], e);
			if (guid_random(e + 16)) goto ioerr;
			le64(e + 32, pt[i].first); le64(e + 40, pt[i].last);
			for (int c = 0; pt[i].name[c]; c++) le16(e + 56 + 2 * c, (uint8_t)pt[i].name[c]);
		}
		uint32_t ecrc = crc32(ent, NENT * ESZ);
		/* protective MBR */
		s0[446 + 1] = 0x00; s0[446 + 2] = 0x02; s0[446 + 4] = 0xEE;
		s0[446 + 5] = 0xFF; s0[446 + 6] = 0xFF; s0[446 + 7] = 0xFF;
		le32(s0 + 446 + 8, 1); le32(s0 + 446 + 12, ns - 1 > 0xFFFFFFFFull ? 0xFFFFFFFFu : (uint32_t)(ns - 1));
		s0[510] = 0x55; s0[511] = 0xAA;
		for (int b = 0; b < 2; b++) { /* 0 = primary, 1 = backup */
			uint64_t me = b ? ns - 1 : 1, other = b ? 1 : ns - 1, eat = b ? ns - 1 - esec : 2;
			memset(hdr, 0, ss);
			memcpy(hdr, "EFI PART", 8); le32(hdr + 8, 0x00010000); le32(hdr + 12, 92);
			le64(hdr + 24, me); le64(hdr + 32, other);
			le64(hdr + 40, 2 + esec); le64(hdr + 48, last_usable);
			memcpy(hdr + 56, dg, 16); le64(hdr + 72, eat);
			le32(hdr + 80, NENT); le32(hdr + 84, ESZ); le32(hdr + 88, ecrc);
			le32(hdr + 16, crc32(hdr, 92));
			if (wr(fd, ent, esec * ss, eat * ss) || wr(fd, hdr, ss, me * ss)) goto ioerr;
		}
	} else {
		uint8_t sig[4];
		if (rnd(sig, 4)) goto ioerr;
		memcpy(s0 + 440, sig, 4);
		uint8_t *e = s0 + 446;
		e[1] = 0xFE; e[2] = 0xFF; e[3] = 0xFF; e[4] = mbr_type[pt[0].type]; e[5] = 0xFE; e[6] = 0xFF; e[7] = 0xFF;
		le32(e + 8, (uint32_t)pt[0].first); le32(e + 12, (uint32_t)(pt[0].last - pt[0].first + 1));
		s0[510] = 0x55; s0[511] = 0xAA;
	}
	if (wr(fd, s0, ss, 0) || fsync(fd)) goto ioerr;
	int rr = -1;
#ifdef OC_GPT_TEST
	rr = 0;
#endif
	for (int i = 0; i < 5 && rr; i++) { rr = ioctl(fd, BLKRRPART); if (rr) sleep(1); }
	close(fd);
	if (rr) { fprintf(stderr, "error: table written, but the kernel did not re-read it: %s\n", strerror(errno)); return 2; }
	for (int i = 0; i < np; i++)
		printf("%s%d %llu %llu %s\n", dev, i + 1, (unsigned long long)pt[i].first,
		       (unsigned long long)pt[i].last, pt[i].name);
	return 0;
ioerr:
	fprintf(stderr, "error: write failed: %s\n", strerror(errno));
	close(fd);
	return 2;
}
