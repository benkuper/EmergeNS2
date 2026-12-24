FROM rust:1.95-bookworm AS compile
WORKDIR /app
COPY Cargo.toml Cargo.lock ./
COPY crates crates
COPY services services
RUN cargo build --locked --release -p api -p runner
FROM debian:bookworm-slim
COPY --from=compile /app/target/release/api /app/target/release/runner /usr/local/bin/
USER 65534:65534
CMD ["api"]
