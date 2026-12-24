# Cross toolchain for the Linux (glibc, aarch64) build of the Machlator runtime, run as a Steam compatibility tool.
FROM ubuntu:24.04
ENV DEBIAN_FRONTEND=noninteractive
COPY ports.sources /etc/apt/sources.list.d/ports.sources
RUN sed -i 's/^Types: deb$/Types: deb\nArchitectures: amd64/' /etc/apt/sources.list.d/ubuntu.sources && \
    dpkg --add-architecture arm64 && apt-get update && \
    apt-get install -y --no-install-recommends clang-18 lld-18 llvm-18 cmake ninja-build python3 ca-certificates curl xz-utils file \
      libc6-dev:arm64 libgcc-13-dev:arm64 linux-libc-dev:arm64 \
      libxcb1-dev:arm64 libx11-dev:arm64 libx11-xcb-dev:arm64 libpulse-dev:arm64 libvulkan-dev:arm64 && \
    rm -rf /var/lib/apt/lists/*
RUN ln -sf /usr/bin/clang-18 /usr/local/bin/clang && ln -sf /usr/bin/clang++-18 /usr/local/bin/clang++ && \
    ln -sf /usr/bin/ld.lld-18 /usr/local/bin/ld.lld && ln -sf /usr/bin/llvm-ar-18 /usr/local/bin/llvm-ar && \
    ln -sf /usr/bin/llvm-ranlib-18 /usr/local/bin/llvm-ranlib && ln -sf /usr/bin/llvm-strip-18 /usr/local/bin/llvm-strip && \
    ln -sf /usr/bin/llvm-nm-18 /usr/local/bin/llvm-nm && ln -sf /usr/bin/llvm-readelf-18 /usr/local/bin/llvm-readelf
# libc++ in the NDK's namespace (std::__ndk1): runtime/darwin/libcxx_bridge.cpp binds to it by mangled name.
RUN curl -fsSL -o /tmp/llvm.tar.xz https://github.com/llvm/llvm-project/releases/download/llvmorg-18.1.8/llvm-project-18.1.8.src.tar.xz && \
    echo '0b58557a6d32ceee97c8d533a59b9212d87e0fc4d2833924eb6c611247db2f2a  /tmp/llvm.tar.xz' | sha256sum -c && \
    tar -xJf /tmp/llvm.tar.xz -C /tmp && rm /tmp/llvm.tar.xz && \
    cmake -G Ninja -S /tmp/llvm-project-18.1.8.src/runtimes -B /tmp/rt \
      -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX=/opt/ndkcxx \
      -DCMAKE_C_COMPILER=clang -DCMAKE_CXX_COMPILER=clang++ \
      -DCMAKE_C_COMPILER_TARGET=aarch64-linux-gnu -DCMAKE_CXX_COMPILER_TARGET=aarch64-linux-gnu \
      -DCMAKE_ASM_COMPILER_TARGET=aarch64-linux-gnu -DCMAKE_AR=/usr/local/bin/llvm-ar -DCMAKE_RANLIB=/usr/local/bin/llvm-ranlib \
      -DCMAKE_C_FLAGS="-march=armv8.2-a+lse+rcpc -fPIC" -DCMAKE_CXX_FLAGS="-march=armv8.2-a+lse+rcpc -fPIC" \
      -DCMAKE_TRY_COMPILE_TARGET_TYPE=STATIC_LIBRARY \
      -DLLVM_ENABLE_RUNTIMES="libcxx;libcxxabi;libunwind" \
      -DLIBCXX_ABI_NAMESPACE=__ndk1 -DLIBCXX_ENABLE_SHARED=OFF -DLIBCXX_ENABLE_STATIC=ON \
      -DLIBCXX_INCLUDE_BENCHMARKS=OFF -DLIBCXX_INCLUDE_TESTS=OFF \
      -DLIBCXXABI_ENABLE_SHARED=OFF -DLIBCXXABI_USE_LLVM_UNWINDER=ON -DLIBCXXABI_ENABLE_STATIC_UNWINDER=ON \
      -DLIBUNWIND_ENABLE_SHARED=OFF -DLIBUNWIND_INCLUDE_TESTS=OFF -DLIBCXXABI_INCLUDE_TESTS=OFF && \
    ninja -C /tmp/rt install && rm -rf /tmp/rt /tmp/llvm-project-18.1.8.src
# XInput2 headers for touch (the library itself is opened at run time: linux/host/host_input.cpp).
RUN apt-get update && apt-get install -y --no-install-recommends libxcb-xinput-dev:arm64 make && rm -rf /var/lib/apt/lists/*
# FFmpeg 8 (libavformat 62, libavcodec 62, libavutil 60, libswresample 6, libswscale 9) for movies: the headers for
# linux/host/android_media.cpp, which opens the libraries at run time, and a decode-only LGPL build of them that the
# package carries in lib/ (build_linux.py), with the decoders of android_media.cpp's codec list.
RUN curl -fsSL -o /tmp/ffmpeg.tar.xz https://ffmpeg.org/releases/ffmpeg-8.0.1.tar.xz && \
    echo '05ee0b03119b45c0bdb4df654b96802e909e0a752f72e4fe3794f487229e5a41  /tmp/ffmpeg.tar.xz' | sha256sum -c && \
    tar -xJf /tmp/ffmpeg.tar.xz -C /tmp && cd /tmp/ffmpeg-8.0.1 && \
    ./configure --prefix=/opt/ffmpeg8 --enable-cross-compile --arch=aarch64 --target-os=linux \
      --host-cc=clang --pkg-config=false --cc="clang --target=aarch64-linux-gnu" \
      --ld="clang --target=aarch64-linux-gnu -fuse-ld=lld" \
      --ar=llvm-ar --ranlib=llvm-ranlib --nm=llvm-nm --strip=llvm-strip --extra-cflags="-march=armv8.2-a" \
      --enable-shared --disable-static --disable-programs --disable-doc --disable-avdevice --disable-avfilter \
      --disable-network --disable-autodetect --disable-everything --enable-protocol=file \
      --enable-demuxer=mov,matroska,ogg,avi,mpegps,mpegts,mp3,aac,flac,wav,ac3,eac3,h264,hevc,m4v,ivf \
      --enable-decoder=h264,hevc,vp8,vp9,mpeg4,mpeg2video,mpeg1video,prores,mjpeg,theora,aac,aac_latm,mp3,mp3float,mp2,mp2float,opus,vorbis,flac,ac3,eac3,alac,pcm_s16le,pcm_s16be,pcm_s24le,pcm_f32le,pcm_u8,adpcm_ima_wav \
      --enable-parser=h264,hevc,vp8,vp9,mpeg4video,mpegvideo,aac,aac_latm,mpegaudio,opus,vorbis,flac,ac3 && \
    make -j"$(nproc)" install && cp COPYING.LGPLv2.1 /opt/ffmpeg8/ && cd / && rm -rf /tmp/ffmpeg-8.0.1 /tmp/ffmpeg.tar.xz
