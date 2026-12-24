FROM ubuntu:26.04
RUN apt-get update && apt-get install -y --no-install-recommends python3 z3 msolve && rm -rf /var/lib/apt/lists/*
COPY provider.py /opt/provider.py
USER 65534:65534
ENTRYPOINT ["python3","-I","-B","/opt/provider.py"]
