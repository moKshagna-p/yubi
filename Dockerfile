# Parallel ranges keep large tool archives off a single slow download connection.
FROM --platform=$BUILDPLATFORM alpine:3.22.0@sha256:8a1f59ffb675680d47db6337b49d22281a139e9d709335b492be023728e11715 AS build-base
RUN sed -i '/community/d' /etc/apk/repositories \
    && apk add --no-cache curl=8.14.1-r4 libcurl=8.14.1-r4 brotli-libs=1.1.1-r0 \
        c-ares=1.34.9-r0 libunistring=1.3-r0 libidn2=2.3.7-r0 \
        nghttp2-libs=1.69.0-r0 libpsl=0.21.5-r3 zstd-libs=1.6.0-r1 \
        xz=5.8.5-r0 xz-libs=5.8.5-r0 musl-dev=1.2.5-r13 libgcc=14.2.0-r6 libstdc++=14.2.0-r6

# Finish package bootstrap before large parallel archive transfers begin.
FROM build-base AS tools
ARG TARGETARCH
ARG BUILDARCH
RUN <<'SH'
set -eu
case "$BUILDARCH" in
  arm64)
    host=aarch64-unknown-linux-musl
    rustc_size=103157984; rustc_hash=4da667812528c17ba5391e8de1813c9c955e8bd4befc455d11bf080e4d4783b1
    cargo_size=11203072; cargo_hash=73b4db5d53d772475873f41847caef82d95cefc7a5b5ca9ca46029c33194ab57
    std_size=27259476; std_hash=f9192506a2bef2d2b79a1865200c9df3d4da598ba6b72af978fe0dbe8a2dbfac
    bindgen_size=11705465; bindgen_hash=99ffc93ce80081b91632e2b539b782821a8f3439ab0fddc645287462b2f55d3d
    ;;
  amd64)
    host=x86_64-unknown-linux-musl
    rustc_size=103250544; rustc_hash=9eb8e88598190dc97162b775349080ae00b222e0b2718da4011ff10f0db4ba07
    cargo_size=11821180; cargo_hash=1d729de129de82ecf00c3f5b9a3e70dedf6a37e16ab66dbdad0f86886a8b2c11
    std_size=38801752; std_hash=5a233ab503d58a3fb65bf7ecaa1b82f821f799dfd94a2613215317097ad43547
    bindgen_size=11860397; bindgen_hash=9687f3bb551b9f66f37ed32a40d7913a00f7962db653054e56857bc306c3227f
    ;;
  *) exit 1 ;;
esac
case "$TARGETARCH" in
  arm64) target=aarch64-unknown-linux-musl; target_std_size=27259476; target_std_hash=f9192506a2bef2d2b79a1865200c9df3d4da598ba6b72af978fe0dbe8a2dbfac ;;
  amd64) target=x86_64-unknown-linux-musl; target_std_size=38801752; target_std_hash=5a233ab503d58a3fb65bf7ecaa1b82f821f799dfd94a2613215317097ad43547 ;;
  *) exit 1 ;;
esac
fetch() {
  url=$1; size=$2; hash=$3; dest=$4; parts=$5; shift 5
  chunk=$(((size + parts - 1) / parts)); pids=''
  part=0
  while [ "$part" -lt "$parts" ]; do
    start=$((part * chunk)); end=$((start + chunk - 1))
    if [ "$end" -ge "$size" ]; then end=$((size - 1)); fi
    curl --fail --location --silent --show-error --retry 2 --retry-all-errors --connect-timeout 15 --speed-limit 1024 --speed-time 30 \
      --max-filesize "$((end - start + 1))" --range "$start-$end" "$@" "$url" -o "$dest.part-$part" &
    pids="$pids $!"; part=$((part + 1))
  done
  for pid in $pids; do wait "$pid"; done
  : > "$dest"
  part=0
  while [ "$part" -lt "$parts" ]; do
    cat "$dest.part-$part" >> "$dest"
    part=$((part + 1))
  done
  echo "$hash  $dest" | sha256sum -c -
  rm "$dest".part-*
}
mkdir /toolchain
base=https://static.rust-lang.org/dist/2026-03-26
fetch "$base/rustc-1.94.1-$host.tar.xz" "$rustc_size" "$rustc_hash" /toolchain/rustc.tar.xz 16 & rustc_pid=$!
fetch "$base/cargo-1.94.1-$host.tar.xz" "$cargo_size" "$cargo_hash" /toolchain/cargo.tar.xz 2 & cargo_pid=$!
fetch "$base/rust-std-1.94.1-$host.tar.xz" "$std_size" "$std_hash" /toolchain/rust-std.tar.xz 8 & std_pid=$!
fetch "$base/rust-std-1.94.1-wasm32-unknown-unknown.tar.xz" 21592824 26b8953083b942aeaf870de742962e4ba17c0da2095725fbf4ab5ab85a4d5fd5 /toolchain/wasm-std.tar.xz 8 & wasm_pid=$!
fetch "https://github.com/wasm-bindgen/wasm-bindgen/releases/download/0.2.130/wasm-bindgen-0.2.130-$host.tar.gz" "$bindgen_size" "$bindgen_hash" /wasm-bindgen.tar.gz 2 & bindgen_pid=$!
if [ "$target" != "$host" ]; then
  fetch "$base/rust-std-1.94.1-$target.tar.xz" "$target_std_size" "$target_std_hash" /toolchain/target-std.tar.xz 8 & target_pid=$!
fi
for pid in "$rustc_pid" "$cargo_pid" "$std_pid" "$wasm_pid" "$bindgen_pid"; do wait "$pid"; done
if [ "$target" != "$host" ]; then wait "$target_pid"; fi
SH

FROM build-base AS market
ENV CARGO_HOME=/usr/local/cargo
ENV PATH=/opt/rust/bin:$PATH
ENV CARGO_TARGET_AARCH64_UNKNOWN_LINUX_MUSL_LINKER=rust-lld \
    CARGO_TARGET_X86_64_UNKNOWN_LINUX_MUSL_LINKER=rust-lld
WORKDIR /app
# Native macro libraries must be visible in the bundled linker's sysroot.
RUN --mount=type=bind,from=tools,target=/tmp/tools \
    mkdir -p /opt/rust \
    && for archive in /tmp/tools/toolchain/*.tar.xz; do \
        xz -dc "$archive" | tar -xf - -C /opt/rust --strip-components=2 || exit 1; \
    done \
    && native_lib="/opt/rust/lib/rustlib/$(rustc -vV | sed -n 's/^host: //p')/lib" \
    && ln -s /usr/lib/libgcc_s.so.1 "$native_lib/libgcc_s.so" \
    && ln -s /usr/lib/libc.so "$native_lib/libc.so" \
    && ln -s /opt/rust/lib/rustlib/*/bin/rust-lld /usr/local/bin/rust-lld \
    && tar -xzf /tmp/tools/wasm-bindgen.tar.gz --strip-components=1 -C /usr/local/bin \
    && test "$(wasm-bindgen --version)" = "wasm-bindgen 0.2.130"
ARG TARGETARCH
COPY Cargo.toml Cargo.lock rust-toolchain.toml ./
COPY src/ ./src/
COPY scripts/ ./scripts/
COPY web/rust/ ./web/rust/
COPY tests/native.rs ./tests/native.rs
COPY tests/fixtures/ ./tests/fixtures/
RUN --mount=type=cache,id=yubi-cargo-registry,target=/usr/local/cargo/registry,sharing=locked \
    --mount=type=cache,id=yubi-cargo-target-musl-${TARGETARCH},target=/app/target,sharing=locked \
    set -eu; \
    case "$TARGETARCH" in \
      arm64) target=aarch64-unknown-linux-musl ;; \
      amd64) target=x86_64-unknown-linux-musl ;; \
      *) exit 1 ;; \
    esac; \
    cargo test --release --locked --target "$target" \
    && cargo build --release --locked --target "$target" \
    && sh scripts/build-dashboard.sh \
    && mkdir /out \
    && cp "target/$target/release/quote-agent" "target/$target/release/profit-replay" "target/$target/release/market-benchmark" /out/ \
    && /out/market-benchmark > web/dist-rust/benchmark.txt

FROM nginx:1.28.0-alpine3.21@sha256:30f1c0d78e0ad60901648be663a710bdadf19e4c10ac6782c235200619158284
COPY deploy/nginx.conf /etc/nginx/nginx.conf
COPY --from=market /app/web/dist-rust /usr/share/nginx/html
COPY --from=market /out/ /usr/local/bin/
USER nginx
EXPOSE 8080
ENTRYPOINT []
CMD ["sh", "-c", "cat /usr/share/nginx/html/benchmark.txt && exec nginx -g 'daemon off;'"]
