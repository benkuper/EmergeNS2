FROM ubuntu:26.04
RUN apt-get update && apt-get install -y --no-install-recommends python3 z3 msolve && rm -rf /var/lib/apt/lists/*
COPY provider.py socket_provider.py /opt/
RUN dpkg-query -W -f='${Package} ${Version}\n' msolve z3 > /opt/solver-versions.txt
RUN install -d -m 0700 -o 65534 -g 65534 /run/emergens/socket \
 && install -m 0400 -o 65534 -g 65534 /dev/null /run/emergens/socket/.keep
USER 65534:65534
ENTRYPOINT ["python3","-I","-B","/opt/provider.py"]
