ARG BUILD_FROM
FROM $BUILD_FROM
RUN apk add --no-cache python3 py3-pillow font-dejavu
COPY display.py run.sh ChakraPetch-SemiBold.ttf OFL.txt /
RUN chmod a+x /run.sh
CMD [ "/run.sh" ]
