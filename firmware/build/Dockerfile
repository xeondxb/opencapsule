# OpenWrt build environment for OpenCapsule (A1470 hardware, bcm53xx target).
# The build tree lives in the Docker volume "tc-openwrt-build".
#
#   docker build -t tc-openwrt-builder firmware/build
#   docker run --rm -it -v tc-openwrt-build:/build -v "<repo>/firmware:/project" tc-openwrt-builder
FROM ubuntu:24.04
ENV DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8
RUN apt-get update && apt-get install -y --no-install-recommends \
      build-essential clang flex bison g++ gawk gcc-multilib g++-multilib gettext git \
      libncurses-dev libssl-dev python3 python3-dev python3-setuptools python3-pyelftools \
      rsync swig unzip zlib1g-dev file wget curl ca-certificates time xz-utils zstd \
      device-tree-compiler u-boot-tools bc cpio quilt patch diffutils perl less vim-tiny \
    && rm -rf /var/lib/apt/lists/*
# OpenWrt refuses to build as root.
RUN useradd -m -u 1001 builder && mkdir -p /build && chown builder:builder /build
USER builder
WORKDIR /build
