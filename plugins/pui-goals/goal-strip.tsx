import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import type { GoalView } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./goal-strip.module.css";

function Elapsed({ elapsedMs, runningSince }: Pick<GoalView, "elapsedMs" | "runningSince">) {
  const { t } = useMessages(messages);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (runningSince === null) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [runningSince]);
  const seconds = Math.floor((elapsedMs + (runningSince === null ? 0 : Math.max(0, now - runningSince))) / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const two = (n: number) => String(n).padStart(2, "0");
  return (
    <span role="timer" aria-label={t("elapsed")} title={t("elapsed")} className={styles.time}>
      {hours ? `${hours}:${two(minutes)}` : minutes}:{two(seconds % 60)}
    </span>
  );
}

type Props = {
  goal: GoalView;
  pending: boolean;
  error?: string | undefined;
  onCommand: (command: "/goal pause" | "/goal resume") => void;
};

export function GoalStrip({ goal, onCommand, pending, error }: Props) {
  const { t } = useMessages(messages);
  const active = goal.status === "working" || goal.status === "review";
  const action = t(active ? "pause" : "resume");
  return (
    <div className={styles.strip} data-goal={goal.status} role="group" aria-label={t("goal")}>
      <span className={styles.label} aria-hidden="true">
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
          <circle cx="10" cy="10" r="8" />
          <circle cx="10" cy="10" r="4.5" />
          <circle cx="10" cy="10" r="1.5" fill="currentColor" stroke="none" />
        </svg>
        {t("goal")}
      </span>
      <span className={styles.objective} title={goal.objective} dir="auto">{goal.objective}</span>
      <span className={styles.details}>
        <span className={styles.status} role="status">{t(goal.status)}</span>
        <Elapsed elapsedMs={goal.elapsedMs} runningSince={goal.runningSince} />
      </span>
      <button
        className={styles.control}
        type="button"
        aria-label={action}
        title={action}
        disabled={pending || goal.budgetExhausted}
        onClick={() => onCommand(active ? "/goal pause" : "/goal resume")}
      >
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" fill="currentColor">
          <path d={active ? "M2 1h3v10H2zM7 1h3v10H7z" : "M2 1l9 5-9 5z"} />
        </svg>
      </button>
      {goal.budgetExhausted && <span className={styles.note}>{t("budget")}</span>}
      {error && <span role="alert" className={styles.note}>{error}</span>}
    </div>
  );
}
