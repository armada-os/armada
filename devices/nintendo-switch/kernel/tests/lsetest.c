// Test the kernel's LSE emulation: run as /init under QEMU -cpu cortex-a57
// (no LSE). Built with -march=armv8.1-a -static. Prints PASS/FAIL lines.
#include <pthread.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <sys/mount.h>
#include <sys/reboot.h>
#include <unistd.h>

static int fails;
#define CHECK(cond, ...) do { if (!(cond)) { fails++; printf("FAIL %s:%d ", __func__, __LINE__); printf(__VA_ARGS__); printf("\n"); } } while (0)

#define LDOP(name, insn, T, R)                                                  \
static T name(T *p, T v)                                                       \
{                                                                              \
	T old;                                                                     \
	asm volatile(insn " %" R "1, %" R "0, [%2]" : "=&r"(old) : "r"(v), "r"(p) : "memory"); \
	return old;                                                                \
}

LDOP(ldaddal_x, "ldaddal", uint64_t, "x")
LDOP(ldadd_w, "ldadd", uint32_t, "w")
LDOP(ldaddh_w, "ldaddh", uint16_t, "w")
LDOP(ldaddb_w, "ldaddb", uint8_t, "w")
LDOP(ldclr_x, "ldclr", uint64_t, "x")
LDOP(ldeor_x, "ldeor", uint64_t, "x")
LDOP(ldsetl_w, "ldsetl", uint32_t, "w")
LDOP(ldsmax_w, "ldsmax", uint32_t, "w")
LDOP(ldsminb_w, "ldsminb", uint8_t, "w")
LDOP(ldumax_x, "ldumax", uint64_t, "x")
LDOP(ldumin_w, "ldumin", uint32_t, "w")
LDOP(swpal_x, "swpal", uint64_t, "x")
LDOP(swpb_w, "swpb", uint8_t, "w")

static uint64_t cas_x(uint64_t *p, uint64_t expect, uint64_t new)
{
	asm volatile("casal %0, %2, [%1]" : "+r"(expect) : "r"(p), "r"(new) : "memory");
	return expect;
}

static uint32_t cash_w(uint16_t *p, uint32_t expect, uint32_t new)
{
	asm volatile("casah %w0, %w2, [%1]" : "+r"(expect) : "r"(p), "r"(new) : "memory");
	return expect;
}

static void casp_x(uint64_t *p, uint64_t *e0, uint64_t *e1, uint64_t n0, uint64_t n1)
{
	register uint64_t x0 asm("x0") = *e0, x1 asm("x1") = *e1;
	register uint64_t x2 asm("x2") = n0, x3 asm("x3") = n1;
	asm volatile("caspal x0, x1, x2, x3, [%4]" : "+r"(x0), "+r"(x1) : "r"(x2), "r"(x3), "r"(p) : "memory");
	*e0 = x0; *e1 = x1;
}

static uint64_t ldapr_x(uint64_t *p)
{
	uint64_t v;
	asm volatile(".arch armv8.3-a\n ldapr %0, [%1]" : "=r"(v) : "r"(p) : "memory");
	return v;
}

static void stadd_w(uint32_t *p, uint32_t v)
{
	asm volatile("stadd %w0, [%1]" : : "r"(v), "r"(p) : "memory");
}

static void single(void)
{
	uint64_t x; uint32_t w; uint16_t h; uint8_t b;
	uint64_t pair[2] __attribute__((aligned(16)));

	x = 40; CHECK(ldaddal_x(&x, 2) == 40 && x == 42, "ldaddal x=%lu", x);
	w = 0xffffffff; CHECK(ldadd_w(&w, 1) == 0xffffffff && w == 0, "ldadd wrap w=%u", w);
	h = 0xffff; CHECK(ldaddh_w(&h, 2) == 0xffff && h == 1, "ldaddh h=%u", h);
	b = 0xff; CHECK(ldaddb_w(&b, 1) == 0xff && b == 0, "ldaddb b=%u", b);
	x = 0xff00; CHECK(ldclr_x(&x, 0x0f00) == 0xff00 && x == 0xf000, "ldclr x=%lx", x);
	x = 0xf0f0; CHECK(ldeor_x(&x, 0xffff) == 0xf0f0 && x == 0x0f0f, "ldeor x=%lx", x);
	w = 1; CHECK(ldsetl_w(&w, 6) == 1 && w == 7, "ldsetl w=%u", w);
	w = (uint32_t)-5; CHECK(ldsmax_w(&w, 3) == (uint32_t)-5 && w == 3, "ldsmax w=%d", (int)w);
	w = 7; CHECK(ldsmax_w(&w, (uint32_t)-9) == 7 && w == 7, "ldsmax neg w=%d", (int)w);
	b = 5; CHECK(ldsminb_w(&b, 0x80) == 5 && b == 0x80, "ldsminb b=%x", b);
	x = 1; CHECK(ldumax_x(&x, ~0ULL) == 1 && x == ~0ULL, "ldumax x=%lx", x);
	w = 9; CHECK(ldumin_w(&w, 0xffffffff) == 9 && w == 9, "ldumin w=%u", w);
	x = 11; CHECK(swpal_x(&x, 22) == 11 && x == 22, "swpal x=%lu", x);
	b = 0xaa; CHECK(swpb_w(&b, 0x55) == 0xaa && b == 0x55, "swpb b=%x", b);
	w = 10; stadd_w(&w, 5); CHECK(w == 15, "stadd w=%u", w);
	x = 5; CHECK(cas_x(&x, 5, 9) == 5 && x == 9, "cas hit x=%lu", x);
	x = 5; CHECK(cas_x(&x, 6, 9) == 5 && x == 5, "cas miss x=%lu", x);
	h = 0x1234; CHECK(cash_w(&h, 0x1234, 0xbeef) == 0x1234 && h == 0xbeef, "cash h=%x", h);
	{
		uint64_t e0 = 1, e1 = 2;
		pair[0] = 1; pair[1] = 2;
		casp_x(pair, &e0, &e1, 7, 8);
		CHECK(e0 == 1 && e1 == 2 && pair[0] == 7 && pair[1] == 8, "casp hit %lu %lu", pair[0], pair[1]);
		e0 = 1; e1 = 2;
		casp_x(pair, &e0, &e1, 3, 4);
		CHECK(e0 == 7 && e1 == 8 && pair[0] == 7 && pair[1] == 8, "casp miss %lu %lu", e0, e1);
	}
	x = 77; CHECK(ldapr_x(&x) == 77, "ldapr");
}

#define THREADS 4
#define ITERS 20000
static uint64_t counter, cas_counter;

static void *worker(void *arg)
{
	for (int i = 0; i < ITERS; i++) {
		ldaddal_x(&counter, 1);
		uint64_t old = cas_counter, prev;
		while ((prev = cas_x(&cas_counter, old, old + 1)) != old)
			old = prev;
	}
	return arg;
}

static void contention(void)
{
	pthread_t t[THREADS];

	for (int i = 0; i < THREADS; i++)
		pthread_create(&t[i], NULL, worker, NULL);
	for (int i = 0; i < THREADS; i++)
		pthread_join(t[i], NULL);
	CHECK(counter == THREADS * ITERS, "ldadd counter %lu", counter);
	CHECK(cas_counter == THREADS * ITERS, "cas counter %lu", cas_counter);
}

int main(void)
{
	char buf[64] = "";
	FILE *f;

	mount("sysfs", "/sys", "sysfs", 0, NULL);
	mount("debugfs", "/sys/kernel/debug", "debugfs", 0, NULL);
	single();
	contention();
	f = fopen("/sys/kernel/debug/arm64_lse_emulated", "r");
	if (f) { fgets(buf, sizeof(buf), f); fclose(f); }
	printf("LSE emulated instructions: %s", buf);
	printf(fails ? "LSETEST FAIL (%d)\n" : "LSETEST PASS\n", fails);
	fflush(stdout);
	reboot(RB_POWER_OFF);
	return 0;
}
