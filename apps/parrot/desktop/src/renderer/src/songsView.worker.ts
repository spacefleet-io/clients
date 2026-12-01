/**
 * PAR-PERF-01: sorts and filters the library's songs off the window, so a 100,000-song list never freezes it. Each
 * answer's positions go back moved, not copied.
 */
import { parrotSongsWorker, type ParrotSongsWorkerRequest } from "@space/parrot-core";

const handle = parrotSongsWorker((reply) => self.postMessage(reply, { transfer: reply.type === "done" ? reply.orders.map((order) => order.buffer) : [] }));
self.addEventListener("message", (event: MessageEvent<ParrotSongsWorkerRequest>) => handle(event.data));
