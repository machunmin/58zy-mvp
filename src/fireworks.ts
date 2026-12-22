import { DurableObject } from "cloudflare:workers";

interface WishRow {
  id: number;
  nick: string;
  wish: string;
  color: string;
  created_at: number;
}

const COLORS = ["#F59E0B", "#FB7185", "#38BDF8", "#A78BFA", "#34D399", "#FDE047"];

export class FireworkPlaza extends DurableObject {
  // 纯内存轻量冷却：0 D1 读写消耗，防连点刷屏
  private lastLaunch = new Map<string, number>();

  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env);
    this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS wishes (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          nick TEXT NOT NULL,
          wish TEXT NOT NULL,
          color TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
      `);
    });
  }

  private getOnlineCount(): number {
    return this.ctx.getWebSockets().length;
  }

  private getRecentWishes(): WishRow[] {
    return this.ctx.storage.sql
      .exec<WishRow>(
        "SELECT id, nick, wish, color, created_at FROM wishes ORDER BY id DESC LIMIT 40"
      )
      .toArray()
      .reverse();
  }

  private broadcast(payload: unknown) {
    const msg = JSON.stringify(payload);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(msg);
      } catch {}
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/fireworks/ws" && request.headers.get("Upgrade") === "websocket") {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server);
      const onlineCount = this.getOnlineCount();
      server.send(
        JSON.stringify({
          type: "init",
          onlineCount,
          wishes: this.getRecentWishes(),
        })
      );
      this.broadcast({ type: "online", onlineCount });
      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname === "/api/fireworks/state") {
      return Response.json({
        onlineCount: this.getOnlineCount(),
        wishes: this.getRecentWishes(),
      });
    }

    if (url.pathname === "/api/fireworks/launch" && request.method === "POST") {
      const now = Date.now();
      const ip = request.headers.get("x-client-ip") || "anon";
      const prev = this.lastLaunch.get(ip) || 0;
      if (now - prev < 1200) {
        return Response.json(
          { error: "愿望正在升空，稍等 1 秒再许下一个吧～" },
          { status: 429 }
        );
      }
      this.lastLaunch.set(ip, now);
      if (this.lastLaunch.size > 200) {
        for (const [k, t] of this.lastLaunch) {
          if (now - t > 10_000) this.lastLaunch.delete(k);
        }
      }

      const body = (await request.json()) as {
        nick?: string;
        wish?: string;
        color?: string;
        xRatio?: number;
      };
      const nick = (body.nick || "匿名旅人").trim().slice(0, 12) || "匿名旅人";
      const wish = (body.wish || "2027 平安顺遂").trim().slice(0, 40) || "2027 平安顺遂";
      const color = COLORS.includes(body.color || "")
        ? body.color!
        : COLORS[Math.floor(Math.random() * COLORS.length)];
      const xRatio =
        typeof body.xRatio === "number" && body.xRatio >= 0.08 && body.xRatio <= 0.92
          ? body.xRatio
          : 0.15 + Math.random() * 0.7;

      this.ctx.storage.sql.exec(
        "INSERT INTO wishes (nick, wish, color, created_at) VALUES (?, ?, ?, ?)",
        nick,
        wish,
        color,
        now
      );

      this.ctx.storage.sql.exec(
        "DELETE FROM wishes WHERE id NOT IN (SELECT id FROM wishes ORDER BY id DESC LIMIT 200)"
      );

      const saved = this.ctx.storage.sql
        .exec<WishRow>(
          "SELECT id, nick, wish, color, created_at FROM wishes ORDER BY id DESC LIMIT 1"
        )
        .toArray()[0];

      const firework = { ...saved, xRatio };
      this.broadcast({
        type: "launch",
        firework,
        onlineCount: this.getOnlineCount(),
      });

      return Response.json({ ok: true, firework });
    }

    return new Response("Not Found", { status: 404 });
  }

  async webSocketMessage(_ws: WebSocket, _message: string | ArrayBuffer) {}

  async webSocketClose(ws: WebSocket, code: number, reason: string) {
    ws.close(code, reason);
    this.broadcast({ type: "online", onlineCount: this.getOnlineCount() });
  }
}
