#!run
import * as rpc from "@hoge1e3/rpc";
import * as assert from "assert";

class Loopback {
  handlers = new Set();
  addEventListener(type, handler) {
    if (type === "message") this.handlers.add(handler);
  }
  removeEventListener(type, handler) {
    if (type === "message") this.handlers.delete(handler);
  }
  postMessage(data, options = {}) {
    const transfer = options.transfer ?? [];
    const cloned = structuredClone(data, { transfer });
    queueMicrotask(() => {
      for (const handler of [...this.handlers]) {
        handler(new MessageEvent("message", { data: cloned }));
      }
      globalThis.dispatchEvent(new MessageEvent("message", { data: cloned }));
    });
  }
}

export async function main() {
  if (typeof globalThis.Worker === "undefined") {
    globalThis.Worker = class Worker {};
  }

  const transport = new Loopback();
  let lastBuffer = null;
  let lastContainerBuffer = null;

  const server = rpc.proxy.server(transport, "transfer", [], {
    sumBuffer(buffer) {
      return [...new Uint8Array(buffer)].reduce((a, b) => a + b, 0);
    },
    readContainer(container) {
      return {
        label: container.label,
        byteLength: container.bytes.byteLength,
        sum: [...new Uint8Array(container.bytes)].reduce((a, b) => a + b, 0),
      };
    },
    makeBuffer(size) {
      const buffer = new ArrayBuffer(size);
      new Uint8Array(buffer).set(Array.from({ length: size }, (_, i) => i + 1));
      lastBuffer = buffer;
      return rpc.proxy.transfer(buffer);
    },
    makeContainer(size) {
      const buffer = new ArrayBuffer(size);
      new Uint8Array(buffer).set(Array.from({ length: size }, (_, i) => i + 1));
      lastContainerBuffer = buffer;
      return rpc.proxy.transfer(
        { label: "return-container", bytes: buffer },
        [buffer]
      );
    },
    checkDetached() {
      return {
        buffer: lastBuffer?.byteLength ?? -1,
        container: lastContainerBuffer?.byteLength ?? -1,
      };
    },
  });

  const client = rpc.proxy.client(transport, "transfer");

  try {
    const copied = new ArrayBuffer(4);
    new Uint8Array(copied).set([1, 2, 3, 4]);
    assert.equal(await client.sumBuffer(copied), 10);
    assert.equal(copied.byteLength, 4);

    const argBuffer = new ArrayBuffer(4);
    new Uint8Array(argBuffer).set([1, 2, 3, 4]);
    assert.equal(await client.sumBuffer(rpc.proxy.transfer(argBuffer)), 10);
    assert.equal(argBuffer.byteLength, 0);

    const argContainerBuffer = new ArrayBuffer(4);
    new Uint8Array(argContainerBuffer).set([10, 20, 30, 40]);
    const argContainer = {
      label: "arg-container",
      bytes: argContainerBuffer,
    };
    assert.deepEqual(
      await client.readContainer(
        rpc.proxy.transfer(argContainer, [argContainerBuffer])
      ),
      { label: "arg-container", byteLength: 4, sum: 100 }
    );
    assert.equal(argContainerBuffer.byteLength, 0);

    const returnedBuffer = await client.makeBuffer(4);
    assert.ok(returnedBuffer instanceof ArrayBuffer);
    assert.deepEqual([...new Uint8Array(returnedBuffer)], [1, 2, 3, 4]);
    assert.equal((await client.checkDetached()).buffer, 0);

    const returnedContainer = await client.makeContainer(4);
    assert.equal(returnedContainer.label, "return-container");
    assert.deepEqual([...new Uint8Array(returnedContainer.bytes)], [1, 2, 3, 4]);
    assert.equal((await client.checkDetached()).container, 0);
  } finally {
    client.__unproxy__.dispose();
    server.dispose();
  }

  this.echo("proxy.transfer: argument and return value tests passed");
}
