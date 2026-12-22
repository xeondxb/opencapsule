/*
 * a1470-smart: minimal SATA SMART reader for the Time Capsule A1470 (OpenCapsule).
 * Replaces smartmontools (needs libstdc++, too big for the 14 MiB image).
 *
 * Reads SMART DATA (0xD0) and SMART THRESHOLDS (0xD1) with ATA PASS-THROUGH (12) over SG_IO,
 * read-only commands only. Prints one JSON object:
 *   {"passed":true,"failing":[],"temperature":21,"power_on_hours":1234,
 *    "attrs":{"Reallocated_Sector_Ct":0,...}}
 * "passed" is false when any attribute's normalized value is at or below its non-zero
 * threshold (the rule smartctl uses for "FAILING_NOW").
 * It does not check the power mode; callers skip it while the disk sleeps (hdparm -C).
 *
 * Usage: a1470-smart /dev/sda      exit 0 ok, 1 error, 8 failing
 */
#include <errno.h>
#include <fcntl.h>
#include <scsi/sg.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <sys/ioctl.h>
#include <unistd.h>

static int smart_cmd(int fd, uint8_t feature, uint8_t *buf)
{
	uint8_t cdb[12] = { 0 }, sense[32] = { 0 };
	sg_io_hdr_t io;

	cdb[0] = 0xa1;          /* ATA PASS-THROUGH (12) */
	cdb[1] = 4 << 1;        /* protocol 4: PIO data-in */
	cdb[2] = 0x0e;          /* t_dir = in, byt_blok = blocks, t_length = sector count */
	cdb[3] = feature;
	cdb[4] = 1;             /* one 512-byte block */
	cdb[5] = 0;
	cdb[6] = 0x4f;          /* SMART signature, LBA mid */
	cdb[7] = 0xc2;          /* SMART signature, LBA high */
	cdb[8] = 0;
	cdb[9] = 0xb0;          /* SMART */

	memset(&io, 0, sizeof(io));
	io.interface_id = 'S';
	io.dxfer_direction = SG_DXFER_FROM_DEV;
	io.cmd_len = sizeof(cdb);
	io.cmdp = cdb;
	io.dxfer_len = 512;
	io.dxferp = buf;
	io.mx_sb_len = sizeof(sense);
	io.sbp = sense;
	io.timeout = 15000;

	if (ioctl(fd, SG_IO, &io) < 0)
		return -errno;
	if ((io.info & SG_INFO_OK_MASK) != SG_INFO_OK && io.status != 0x02)
		return -EIO;
	return 0;
}

static int checksum_ok(const uint8_t *b)
{
	uint8_t s = 0;
	for (int i = 0; i < 512; i++)
		s += b[i];
	return s == 0;
}

static const char *attr_name(int id)
{
	switch (id) {
	case 5: return "Reallocated_Sector_Ct";
	case 9: return "Power_On_Hours";
	case 187: return "Reported_Uncorrect";
	case 188: return "Command_Timeout";
	case 194: return "Temperature_Celsius";
	case 197: return "Current_Pending_Sector";
	case 198: return "Offline_Uncorrectable";
	case 199: return "UDMA_CRC_Error_Count";
	default: return NULL;
	}
}

int main(int argc, char **argv)
{
	uint8_t data[512], thr[512];
	int fd, failing_n = 0, first = 1;
	long temperature = -1, poh = -1;
	char failing[256] = "";

	if (argc != 2) {
		fprintf(stderr, "usage: %s /dev/sdX\n", argv[0]);
		return 1;
	}
	fd = open(argv[1], O_RDONLY | O_NONBLOCK);
	if (fd < 0) {
		printf("{\"error\":\"open failed: %s\"}\n", strerror(errno));
		return 1;
	}
	if (smart_cmd(fd, 0xd0, data) || smart_cmd(fd, 0xd1, thr)) {
		printf("{\"error\":\"SMART command failed\"}\n");
		close(fd);
		return 1;
	}
	close(fd);
	if (!checksum_ok(data)) {
		printf("{\"error\":\"SMART data checksum wrong\"}\n");
		return 1;
	}

	printf("{\"attrs\":{");
	for (int i = 0; i < 30; i++) {
		const uint8_t *a = data + 2 + i * 12;
		const uint8_t *t = thr + 2 + i * 12;
		int id = a[0], value = a[3];
		uint64_t raw = 0;
		const char *n;

		if (id == 0)
			continue;
		for (int k = 5; k >= 0; k--)
			raw = (raw << 8) | a[5 + k];
		/* threshold table entries are in the same order; match by id to be safe */
		if (t[0] == id && t[1] != 0 && value != 0 && value <= t[1] && failing_n < 20) {
			char one[16];
			snprintf(one, sizeof(one), "%s%d", failing_n ? "," : "", id);
			strncat(failing, one, sizeof(failing) - strlen(failing) - 1);
			failing_n++;
		}
		if (id == 194)
			temperature = raw & 0xff;
		if (id == 9)
			poh = raw & 0xffffffffULL;
		n = attr_name(id);
		if (n) {
			printf("%s\"%s\":%llu", first ? "" : ",", n,
			       (unsigned long long)((id == 194) ? (raw & 0xff) : (id == 9) ? (raw & 0xffffffffULL) : (raw & 0xffffffffffffULL)));
			first = 0;
		}
	}
	printf("},\"passed\":%s,\"failing\":[%s]", failing_n ? "false" : "true", failing);
	if (temperature >= 0)
		printf(",\"temperature\":%ld", temperature);
	if (poh >= 0)
		printf(",\"power_on_hours\":%ld", poh);
	printf("}\n");
	return failing_n ? 8 : 0;
}
