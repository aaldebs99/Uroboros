import {
  createServer as createHttpServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { connect, createServer, type AddressInfo, type Socket } from "node:net";

/** An HTTP proxy on 127.0.0.1 that tunnels CONNECT, as TTV LOL PRO's do, so no test reaches one. */
export interface FakeConnectProxy {
  /** `127.0.0.1:<port>`, as a proxy server is written in Settings › Twitch ads. */
  address: string;
  /** Each CONNECT's target (`host:port`), in order. */
  targets: string[];
  /** Answer CONNECTs to `host:port` targets matching this with 403, as the real ones refuse video. */
  refuse: (target: string) => boolean;
  close: () => Promise<void>;
}

export async function fakeConnectProxy(): Promise<FakeConnectProxy> {
  const sockets = new Set<Socket>();
  const proxy: FakeConnectProxy = {
    address: "",
    targets: [],
    refuse: () => false,
    close: () =>
      new Promise((resolve) => {
        for (const s of sockets) s.destroy();
        server.close(() => {
          resolve();
        });
      }),
  };
  const server = createServer((client) => {
    sockets.add(client);
    client.on("error", () => undefined);
    client.once("data", (head) => {
      const target = /^CONNECT (\S+) HTTP/.exec(head.toString("latin1"))?.[1];
      if (target === undefined || proxy.refuse(target)) {
        client.end("HTTP/1.1 403 Forbidden\r\n\r\n");
        if (target !== undefined) proxy.targets.push(target);
        return;
      }
      proxy.targets.push(target);
      const host = target.slice(0, target.lastIndexOf(":"));
      const port = target.slice(target.lastIndexOf(":") + 1);
      const upstream = connect(Number(port), host, () => {
        client.write("HTTP/1.1 200 Connection established\r\n\r\n");
        upstream.pipe(client);
        client.pipe(upstream);
      });
      sockets.add(upstream);
      upstream.on("error", () => client.destroy());
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  proxy.address = `127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  return proxy;
}

/** A plain HTTP server on 127.0.0.1 answering every request with `answer`; its base URL. */
export async function fakeHttp(
  answer: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<{ base: string; close: () => Promise<void> }> {
  const server = createHttpServer(answer);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    base: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
}
