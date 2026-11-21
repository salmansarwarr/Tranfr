# We cannot use $(shell pwd), which will return unix path format on Windows,
# making it hard to use.
cur_dir = $(dir $(abspath $(firstword $(MAKEFILE_LIST))))

TOP := $(shell cd "$(cur_dir)"; while [ ! -f scripts/find_clang ] && [ ! -e .git ] && [ "$$PWD" != "/" ]; do cd ..; done; pwd)
ifeq ($(shell ls "$(TOP)/scripts/find_clang" 2>/dev/null),)
$(error scripts/find_clang not found; please run make from a workspace root containing scripts/find_clang (or use standalone-contract))
endif

# RUSTFLAGS that are likely to be tweaked by developers. For example,
# while we enable debug logs by default here, some might want to strip them
# for minimal code size / consumed cycles.
CUSTOM_RUSTFLAGS := -C debug-assertions
# Panic-location strings survive --strip-all and otherwise embed the
# builder's absolute paths (~/.cargo/registry/..., the rustup toolchain's
# sysroot, the checkout directory), so the same source built in a different
# home directory, checkout path, or rustup toolchain directory name
# ("stable-..." vs "1.98.1-...") produces different bytes. Remapping them to
# fixed prefixes makes the binary independent of where it was built.
CARGO_HOME_DIR := $(or $(CARGO_HOME),$(HOME)/.cargo)
RUST_SYSROOT := $(shell rustc --print sysroot)
# Standard-library paths need one more step. Without the rust-src component
# (as on a fresh CI runner) rustc embeds them as /rustc/<commit-hash>/library/…;
# with rust-src installed it rewrites them to the real copy under the sysroot.
# Mapping that copy back to /rustc/<commit-hash> makes both cases identical.
RUST_SRC_DIR := $(RUST_SYSROOT)/lib/rustlib/src/rust
RUSTC_COMMIT := $(shell rustc -vV | sed -n 's/^commit-hash: //p')
# rustc applies the LAST matching remap, so broader prefixes go first: if
# CARGO_HOME or the sysroot live inside the checkout (common in containers),
# their more specific mappings still win, and rust-src beats the sysroot.
REPRO_RUSTFLAGS := --remap-path-prefix=$(TOP)=/tranfr --remap-path-prefix=$(CARGO_HOME_DIR)=/cargo --remap-path-prefix=$(RUST_SYSROOT)=/rustc --remap-path-prefix=$(RUST_SRC_DIR)=/rustc/$(RUSTC_COMMIT)
# RUSTFLAGS that are less likely to be tweaked by developers. Most likely
# one would want to keep the default values here.
FULL_RUSTFLAGS := -C target-feature=+zba,+zbb,+zbc,+zbs -C passes=lower-atomic $(REPRO_RUSTFLAGS) $(CUSTOM_RUSTFLAGS)
# Additional cargo args to append here. For example, one can use
# make test CARGO_ARGS="-- --nocapture" so as to inspect data emitted to
# stdout in unit tests
CARGO_ARGS :=
MODE := release
# Tweak this to change the clang version to use for building C code. By default
# we use a bash script with some heuristics to find clang in current system.
CLANG := $(shell $(TOP)/scripts/find_clang)
AR := $(subst clang,llvm-ar,$(CLANG))
OBJCOPY := $(subst clang,llvm-objcopy,$(CLANG))
# When this is set to some value, the generated binaries will be copied over
BUILD_DIR :=
# Generated binaries to copy. By convention, a Rust crate's directory name will
# likely match the crate name, which is also the name of the final binary.
# However if this is not the case, you can tweak this variable. As the name hints,
# more than one binary is supported here.
BINARIES := $(notdir $(shell pwd))

ifeq (release,$(MODE))
	MODE_ARGS := --release
endif

default: build test

build:
	RUSTFLAGS="$(FULL_RUSTFLAGS)" TARGET_CC="$(CLANG)" TARGET_AR="$(AR)" \
		cargo build --target=riscv64imac-unknown-none-elf $(MODE_ARGS) $(CARGO_ARGS)
	@set -eu; \
	if [ "x$(BUILD_DIR)" != "x" ]; then \
		for binary in $(BINARIES); do \
			echo "Copying binary $$binary to build directory"; \
			cp $(TOP)/target/riscv64imac-unknown-none-elf/$(MODE)/$$binary $(TOP)/$(BUILD_DIR); \
			cp $(TOP)/$(BUILD_DIR)/$$binary $(TOP)/$(BUILD_DIR)/$$binary.debug; \
			$(OBJCOPY) --strip-debug --strip-all $(TOP)/$(BUILD_DIR)/$$binary; \
		done \
	fi

# test, check, clippy and fmt here are provided for completeness,
# there is nothing wrong invoking cargo directly instead of make.
test:
	cargo test $(CARGO_ARGS)

check:
	cargo check $(CARGO_ARGS)

clippy:
	cargo clippy $(CARGO_ARGS)

fmt:
	cargo fmt $(CARGO_ARGS)

# Arbitrary cargo command is supported here. For example:
#
# make cargo CARGO_CMD=expand CARGO_ARGS="--ugly"
#
# Invokes:
# cargo expand --ugly
CARGO_CMD :=
cargo:
	cargo $(CARGO_CMD) $(CARGO_ARGS)

clean:
	cargo clean

prepare:
	rustup target add riscv64imac-unknown-none-elf

.PHONY: build test check clippy fmt cargo clean prepare
