# Evelyn C edition. Needs only a C compiler and the math library.
#   make            builds out/evelyn, out/evelyn_proto, out/evelyn_test, out/evelyn_metal
#   make test       runs the C unit tests
# -ffp-contract=off keeps the floating point results identical to the JavaScript edition.
CC      ?= gcc
CFLAGS  ?= -O2 -std=c89 -pedantic -Wall -Wextra -ffp-contract=off
METAL_CFLAGS ?= -O2 -Wall -Wextra
LDLIBS  = -lm
METAL_LIBS = -lpthread -lm

all: out/evelyn out/evelyn_proto out/evelyn_test out/evelyn_metal out/evelyn_metal_test

out:
	mkdir -p out

out/evelyn: out evelyn_cli.c evelyn.c evelyn.h evelyn_data.h
	$(CC) $(CFLAGS) -o $@ evelyn_cli.c evelyn.c $(LDLIBS)

out/evelyn_proto: out evelyn_proto.c evelyn.c evelyn.h evelyn_data.h
	$(CC) $(CFLAGS) -o $@ evelyn_proto.c evelyn.c $(LDLIBS)

out/evelyn_test: out evelyn_test.c evelyn.c evelyn.h evelyn_data.h
	$(CC) $(CFLAGS) -o $@ evelyn_test.c evelyn.c $(LDLIBS)

out/evelyn_metal: out evelyn_metal.c evelyn_roy3.c evelyn_roy3_ext.c evelyn_x86_jit.c evelyn_cpuid.c evelyn_roy3.h evelyn_roy3_ext.h evelyn_x86_jit.h evelyn_cpuid.h
	$(CC) $(METAL_CFLAGS) -o $@ evelyn_metal.c evelyn_roy3.c evelyn_roy3_ext.c evelyn_x86_jit.c evelyn_cpuid.c $(METAL_LIBS)

out/evelyn_metal_test: out evelyn_metal_test.c evelyn_roy3.c evelyn_roy3_ext.c evelyn_x86_jit.c evelyn_cpuid.c evelyn_roy3.h evelyn_roy3_ext.h evelyn_x86_jit.h evelyn_cpuid.h
	$(CC) $(METAL_CFLAGS) -o $@ evelyn_metal_test.c evelyn_roy3.c evelyn_roy3_ext.c evelyn_x86_jit.c evelyn_cpuid.c $(METAL_LIBS)

test: out/evelyn_test
	./out/evelyn_test

clean:
	rm -rf out
