FROM rust:1.95-bookworm AS compile
WORKDIR /app
COPY Cargo.toml Cargo.lock ./
COPY crates crates
COPY services/api services/api
COPY services/runner services/runner
RUN cargo build --locked --release -p api -p runner \
 && mkdir /out \
 && cp target/release/api target/release/runner /out/ \
 && rm -rf target
FROM debian:bookworm-slim
COPY --from=compile /out/api /out/runner /usr/local/bin/
USER 65534:65534
CMD ["api"]
