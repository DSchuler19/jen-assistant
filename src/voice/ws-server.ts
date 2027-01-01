import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";

const WS_MAGIC_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const MAX_FRAME_BYTES = 4 * 1024 * 1024;

function encodeFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.length;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

export class LocalWebSocketConnection extends EventEmitter {
  private readonly socket: Duplex;
  private buffer: Buffer = Buffer.alloc(0);
  private fragmentedOpcode: number | null = null;
  private fragmentedChunks: Buffer[] = [];
  private closed = false;

  public constructor(socket: Duplex, initialHead?: Buffer) {
    super();
    this.socket = socket;

    this.socket.on("data", (chunk: Buffer) => {
      this.onData(chunk);
    });
    this.socket.on("close", () => {
      this.handleClosed(1006, "");
    });
    this.socket.on("error", (err: Error) => {
      if (!this.closed) {
        this.emit("error", err);
      }
      this.handleClosed(1006, err.message);
    });

    if (initialHead && initialHead.length > 0) {
      this.onData(initialHead);
    }
  }

  public get isOpen(): boolean {
    return !this.closed && !this.socket.destroyed && this.socket.writable;
  }

  public sendText(text: string): void {
    if (!this.isOpen) return;
    try {
      this.socket.write(encodeFrame(0x1, Buffer.from(text, "utf8")));
    } catch {
      this.close(1011, "write_error");
    }
  }

  public sendJson(payload: unknown): void {
    this.sendText(JSON.stringify(payload));
  }

  public sendPing(data = Buffer.alloc(0)): void {
    if (!this.isOpen) return;
    try {
      this.socket.write(encodeFrame(0x9, data));
    } catch {
      // ignore
    }
  }

  public close(code = 1000, reason = ""): void {
    if (this.closed) return;
    this.closed = true;
    try {
      if (!this.socket.destroyed && this.socket.writable) {
        const reasonBuf = Buffer.from(reason.slice(0, 120), "utf8");
        const payload = Buffer.alloc(2 + reasonBuf.length);
        payload.writeUInt16BE(code, 0);
        reasonBuf.copy(payload, 2);
        this.socket.write(encodeFrame(0x8, payload));
      }
    } catch {
      // ignore
    } finally {
      try {
        this.socket.end();
      } catch {
        // ignore
      }
      this.emit("close", code, reason);
    }
  }

  private handleClosed(code: number, reason: string): void {
    if (this.closed) return;
    this.closed = true;
    this.emit("close", code, reason);
  }

  private onData(chunk: Buffer): void {
    if (this.closed) return;
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);

    while (this.buffer.length >= 2) {
      const b0 = this.buffer[0]!;
      const b1 = this.buffer[1]!;
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this.buffer.length < 4) return;
        payloadLen = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this.buffer.length < 10) return;
        const bigLen = this.buffer.readBigUInt64BE(2);
        if (bigLen > BigInt(MAX_FRAME_BYTES)) {
          this.close(1009, "Frame too large");
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      if (payloadLen > MAX_FRAME_BYTES) {
        this.close(1009, "Frame too large");
        return;
      }

      const maskLen = masked ? 4 : 0;
      const frameEnd = offset + maskLen + payloadLen;
      if (this.buffer.length < frameEnd) return;

      const payload = Buffer.allocUnsafe(payloadLen);
      if (masked) {
        const maskKey = this.buffer.subarray(offset, offset + 4);
        const dataStart = offset + 4;
        for (let i = 0; i < payloadLen; i++) {
          payload[i] = this.buffer[dataStart + i]! ^ maskKey[i & 3]!;
        }
      } else {
        this.buffer.copy(payload, 0, offset, frameEnd);
      }

      this.buffer = this.buffer.subarray(frameEnd);

      // Control frames
      if (opcode === 0x8) {
        const closeCode = payload.length >= 2 ? payload.readUInt16BE(0) : 1000;
        const closeReason = payload.length > 2 ? payload.subarray(2).toString("utf8") : "";
        this.close(closeCode, closeReason);
        return;
      }
      if (opcode === 0x9) {
        if (this.isOpen) {
          this.socket.write(encodeFrame(0xA, payload));
        }
        continue;
      }
      if (opcode === 0xA) {
        continue;
      }

      // Data frames (text / binary / continuation)
      if (opcode === 0x1 || opcode === 0x2) {
        if (fin) {
          this.emitMessage(opcode, payload);
        } else {
          this.fragmentedOpcode = opcode;
          this.fragmentedChunks = [payload];
        }
      } else if (opcode === 0x0 && this.fragmentedOpcode !== null) {
        this.fragmentedChunks.push(payload);
        if (fin) {
          const full = Buffer.concat(this.fragmentedChunks);
          const op = this.fragmentedOpcode;
          this.fragmentedOpcode = null;
          this.fragmentedChunks = [];
          this.emitMessage(op, full);
        }
      }
    }
  }

  private emitMessage(opcode: number, payload: Buffer): void {
    if (opcode === 0x1) {
      this.emit("message", payload.toString("utf8"), false);
    } else {
      this.emit("message", payload, true);
    }
  }
}

export function upgradeLocalWebSocket(
  req: IncomingMessage,
  socket: Duplex,
  head: Buffer
): LocalWebSocketConnection | null {
  const upgrade = (req.headers.upgrade ?? "").toLowerCase();
  const key = req.headers["sec-websocket-key"];
  if (upgrade !== "websocket" || typeof key !== "string" || !key.trim()) {
    socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return null;
  }

  const accept = createHash("sha1")
    .update(key.trim() + WS_MAGIC_GUID)
    .digest("base64");

  socket.write(
    [
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${accept}`,
      "",
      "",
    ].join("\r\n")
  );

  return new LocalWebSocketConnection(socket, head);
}
