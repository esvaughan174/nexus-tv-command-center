FROM alpine:3.22
RUN apk add --no-cache python3 py3-cryptography
COPY server.py /srv/server.py
CMD ["/usr/bin/python3","-u","/srv/server.py"]
