#!/usr/bin/env bun

// Keep the predev command name for existing callers. Only a successful bind
// proves a port is available. Never inspect, signal or replace its current owner.
import { createServer } from "node:net";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { DEFAULT_BACKEND_PORT, DEFAULT_WEB_PORT } from "../config/app-config.mjs";

export function webDevPorts(env = process.env) {
  return [
    env.VOICECHEAP_LOCAL_PORT?.trim() || DEFAULT_BACKEND_PORT,
    env.VOICECHEAP_LOCAL_UI_PORT?.trim() || DEFAULT_WEB_PORT,
  ];
}

function checkPort(port, host, serverFactory) {
  return new Promise((resolve, reject) => {
    const server = serverFactory();
    server.once("error", (error) => {
      if (host === "::1" && ["EAFNOSUPPORT", "EADDRNOTAVAIL"].includes(error.code)) {
        resolve(); // IPv6 is disabled on this host.
        return;
      }
      reject(new Error(
        "Development port " + port + " on " + host + " is unavailable (" +
        (error.code ?? "bind failed") + "). Choose another port or close the listener yourself.",
        { cause: error },
      ));
    });
    server.listen({ host, port, exclusive: true }, () => {
      server.close((error) => error ? reject(error) : resolve());
    });
  });
}

export async function clearDevPorts(ports = webDevPorts(), serverFactory = createServer) {
  const values = ports.map(Number);
  if (!values.length || values.some((port) => !Number.isInteger(port) || port < 1 || port > 65535))
    throw new TypeError("Invalid development port list");
  if (new Set(values).size !== values.length)
    throw new Error("Development ports must be distinct");
  for (const port of values) {
    await checkPort(port, "127.0.0.1", serverFactory);
    await checkPort(port, "::1", serverFactory);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    await clearDevPorts(process.argv.length > 2 ? process.argv.slice(2) : webDevPorts());
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
