import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { createServer } from "node:net";
import { readFileSync } from "node:fs";
import test from "node:test";
import { clearDevPorts, webDevPorts } from "../../scripts/clear-dev-ports.mjs";

test("the web preflight uses Local defaults and explicit Local overrides only", () => {
  assert.deepEqual(webDevPorts({}), [49370, 49371]);
  assert.deepEqual(webDevPorts({ OMNIVOICE_PORT: "3900", VOICESTUDIO_UI_PORT: "3901" }), [49370, 49371]);
  assert.deepEqual(webDevPorts({ VOICECHEAP_LOCAL_PORT: "4100", VOICECHEAP_LOCAL_UI_PORT: "4101" }).map(Number), [4100, 4101]);
});

for (const ports of [[], [0], [-1], [1.5], [65536], [NaN], ["bad"], [4100, "4100"]]) {
  test("invalid or duplicate ports fail before binding: " + JSON.stringify(ports), async () => {
    await assert.rejects(clearDevPorts(ports, () => assert.fail("unexpected bind")), /Invalid|distinct/);
  });
}

function harness({ error, failHost = "127.0.0.1", closeError } = {}) {
  const operations = [];
  return {
    operations,
    factory() {
      const server = new EventEmitter();
      server.listen = ({ port, host, exclusive }, done) => {
        assert.equal(exclusive, true);
        operations.push(["bind", host, port]);
        if (error && host === failHost) server.emit("error", Object.assign(new Error(error), { code: error }));
        else done();
      };
      server.close = (done) => {
        operations.push(["close"]);
        done(closeError);
      };
      return server;
    },
  };
}

test("bind checks immediately release their own IPv4 and IPv6 probes", async () => {
  const probe = harness();
  await clearDevPorts([4100, 4101], probe.factory);
  assert.deepEqual(probe.operations, [4100, 4101].flatMap(port => [
    ["bind", "127.0.0.1", port], ["close"], ["bind", "::1", port], ["close"],
  ]));
});

for (const host of ["127.0.0.1", "::1"]) {
  for (const code of ["EADDRINUSE", "EACCES", "EMFILE", "EPERM"]) {
    test(host + " " + code + " never triggers process lookup or termination", async () => {
      const probe = harness({ error: code, failHost: host });
      await assert.rejects(clearDevPorts([4100, 4101], probe.factory), (error) => {
        assert.equal(error.cause.code, code);
        assert.match(error.message, /4100/);
        return true;
      });
      assert.deepEqual(probe.operations.at(-1), ["bind", host, 4100]);
    });
  }
}

for (const code of ["EAFNOSUPPORT", "EADDRNOTAVAIL"]) {
  test("an IPv4-only host can start: " + code, async () => {
    await clearDevPorts([4100], harness({ error: code, failHost: "::1" }).factory);
    await assert.rejects(clearDevPorts([4100], harness({ error: code }).factory));
  });
}

test("failure to release a probe stops preflight", async () => {
  await assert.rejects(clearDevPorts([4100], harness({ closeError: new Error("close failed") }).factory), /close failed/);
});

test("a real listener in this checkout survives a conflict and its port is reusable after it closes", async () => {
  const listener = createServer();
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  const { port } = listener.address();
  try {
    await assert.rejects(clearDevPorts([port]), /EADDRINUSE/);
    assert.equal(listener.listening, true);
    assert.equal(listener.address().port, port);
  } finally {
    await new Promise(resolve => listener.close(resolve));
  }
  await clearDevPorts([port]);
});

test("the preflight cannot signal a recycled pid, installed app or foreign process", () => {
  const source = readFileSync(new URL("../../scripts/clear-dev-ports.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(source, /child_process|process\.kill|taskkill|Stop-Process|SIGKILL|SIGTERM|lsof/);
});
