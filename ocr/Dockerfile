# The receipt reader: PaddleOCR's models run with ONNX Runtime (RapidOCR), on the processor.
# The models come inside the Python package, so nothing is fetched when it runs.
FROM python:3.12-slim
RUN pip install --no-cache-dir rapidocr-onnxruntime==1.4.4 onnxruntime==1.32.0 numpy==2.6.0 \
 && pip uninstall -y opencv-python && pip install --no-cache-dir --force-reinstall --no-deps opencv-python-headless==5.1.0.95
WORKDIR /srv
COPY server.py .
USER nobody
EXPOSE 8000
CMD ["python", "server.py"]
