"""One reader per device. Backpressure is reported, never overwrite unread bytes."""

import threading


class BufferedPort:
    def __init__(self, device, capacity=1 << 20):
        self.device = device
        self.capacity = capacity
        self.pending = bytearray()
        self.lock = threading.Lock()
        self.stop = threading.Event()
        self.error = None
        self.full = 0
        self.peak = 0
        self.thread = threading.Thread(target=self._reader, daemon=True)
        self.thread.start()

    def _reader(self):
        try:
            while not self.stop.is_set():
                with self.lock:
                    space = self.capacity - len(self.pending)
                if space == 0:
                    self.stop.wait(0.003)
                    continue
                n = self.device.in_waiting
                data = self.device.read(min(space, n or 1, 65536))
                if data:
                    with self.lock:
                        self.pending.extend(data)
                        self.peak = max(self.peak, len(self.pending))
                        if len(self.pending) == self.capacity:
                            self.full += 1
                else:
                    self.stop.wait(0.002)
        except OSError as e:
            self.error = e
        except Exception as e:
            self.error = OSError(str(e))

    @property
    def is_open(self):
        return not self.stop.is_set()

    @property
    def in_waiting(self):
        with self.lock:
            if self.error and not self.pending:
                raise self.error
            return len(self.pending)

    def read(self, n):
        with self.lock:
            data = bytes(self.pending[:n])
            del self.pending[:n]
            return data

    def close(self):
        self.stop.set()
        self.thread.join()
        self.device.close()
