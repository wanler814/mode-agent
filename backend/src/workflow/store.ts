import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { WorkflowSession } from "@mold-agent/shared";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(currentDir, "../../data/sessions");

export class SessionStore {
  private readonly sessions = new Map<string, WorkflowSession>();
  private readonly persistToDisk: boolean;

  constructor(options?: { persistToDisk?: boolean }) {
    this.persistToDisk = options?.persistToDisk ?? true;
    if (this.persistToDisk) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      this.loadAllFromDisk();
    }
  }

  private loadAllFromDisk(): void {
    try {
      const files = fs.readdirSync(DATA_DIR).filter((f) => f.endsWith(".json"));
      for (const file of files) {
        const raw = fs.readFileSync(path.join(DATA_DIR, file), "utf-8");
        const parsed = JSON.parse(raw) as WorkflowSession;
        // Only load V4 6-system sessions cleanly
        if (parsed && parsed.sessionId && parsed.nodes?.node6) {
          this.sessions.set(parsed.sessionId, parsed);
        }
      }
    } catch {
      // Ignore corrupt/empty disk state on startup
    }
  }

  save(session: WorkflowSession): WorkflowSession {
    session.updatedAt = new Date().toISOString();
    this.sessions.set(session.sessionId, session);
    if (this.persistToDisk) {
      const target = path.join(DATA_DIR, `${session.sessionId}.json`);
      const tmp = `${target}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(session, null, 2), "utf-8");
      fs.renameSync(tmp, target);
    }
    return session;
  }

  get(sessionId: string): WorkflowSession | undefined {
    return this.sessions.get(sessionId);
  }

  list(): Array<{
    sessionId: string;
    title: string;
    updatedAt: string;
    cadPlugin: string;
    overallStage: string;
  }> {
    return Array.from(this.sessions.values())
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((s) => {
        const statuses = [
          s.nodes.node1.status,
          s.nodes.node2.status,
          s.nodes.node3.status,
          s.nodes.node4.status,
          s.nodes.node5.status,
          s.nodes.node6.status,
        ];
        let overallStage = "进行中";
        if (statuses.includes("BLOCKED")) overallStage = "已阻塞（待补全）";
        else if (statuses.includes("AWAITING_APPROVAL")) overallStage = "待人工审批";
        else if (statuses.every((st) => st === "COMPLETED")) overallStage = "已完成交付";
        else if (statuses.every((st) => st === "PENDING")) overallStage = "待启动";

        return {
          sessionId: s.sessionId,
          title: s.title,
          updatedAt: s.updatedAt,
          cadPlugin: s.cadPlugin,
          overallStage,
        };
      });
  }

  delete(sessionId: string): void {
    this.sessions.delete(sessionId);
    if (this.persistToDisk) {
      const target = path.join(DATA_DIR, `${sessionId}.json`);
      if (fs.existsSync(target)) fs.unlinkSync(target);
    }
  }
}
