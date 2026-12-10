export type CommandRiskLevel = "high" | "medium" | "low";

export interface CommandRiskAssessment {
  level: CommandRiskLevel;
  reasons: string[];
}

interface RiskRule {
  pattern: RegExp;
  reason: string;
}

const HIGH_RISK_RULES: readonly RiskRule[] = [
  {
    pattern:
      /\brm\b[^\n;|&]*(?:-[a-zA-Z]*[rR][a-zA-Z]*f[a-zA-Z]*|-[a-zA-Z]*f[a-zA-Z]*[rR][a-zA-Z]*|(?:-[rR]|--recursive)\b[^\n;|&]*(?:-f|--force)\b|(?:-f|--force)\b[^\n;|&]*(?:-[rR]|--recursive)\b)/,
    reason: "Recursive forced deletion (rm -rf)",
  },
  {
    pattern: /\bRemove-Item\b[^\n;|&]*(?:-Recurse\b[^\n;|&]*-Force\b|-Force\b[^\n;|&]*-Recurse\b)/i,
    reason: "Recursive forced deletion (Remove-Item -Recurse -Force)",
  },
  {
    pattern: /\bdel\b[^\n;|&]*\/f\b/i,
    reason: "Forced file deletion (del /f)",
  },
  {
    pattern: /\bgit\s+push\b[^\n;|&]*(?:\s--force(?:-with-lease)?\b|\s-f\b)/i,
    reason: "Force git push",
  },
  {
    pattern: /\bgit\s+reset\b[^\n;|&]*\s--hard\b/i,
    reason: "Hard git reset",
  },
  {
    pattern: /\b(?:drop\s+table|truncate\s+table|delete\s+from)\b/i,
    reason: "Destructive SQL statement",
  },
  {
    pattern: /(?:^|[;&|(\s])sudo\s+/i,
    reason: "Elevated privileges (sudo)",
  },
  {
    pattern: /\bchmod\s+(?:-[a-zA-Z]+\s+)*0?777\b/i,
    reason: "World-writable permissions (chmod 777)",
  },
  {
    pattern: /\bmkfs(?:\.[a-z0-9_+-]+)?\b/i,
    reason: "Filesystem formatting (mkfs)",
  },
  {
    pattern: /\bdd\b[^\n;|&]*\bif=/i,
    reason: "Raw disk write (dd)",
  },
  {
    pattern: /\b(?:curl|wget)\b[^\n;]*\|\s*(?:sudo\s+)?(?:ba|z|da|k|a)?sh\b/i,
    reason: "Piped remote shell execution",
  },
  {
    pattern:
      /\b(?:iwr|Invoke-WebRequest|irm|Invoke-RestMethod)\b[^\n;]*\|\s*(?:iex|Invoke-Expression)\b/i,
    reason: "Piped remote PowerShell execution",
  },
];

const MEDIUM_RISK_RULES: readonly RiskRule[] = [
  {
    pattern: /\bgit\s+push\b/i,
    reason: "Pushes commits to remote (git push)",
  },
  {
    pattern: /\bnpm\s+publish\b/i,
    reason: "Publishes package to registry (npm publish)",
  },
  {
    pattern: /\bdocker\s+rm\b/i,
    reason: "Removes Docker container (docker rm)",
  },
  {
    pattern: /\bkill\b[^\n;|&]*(?:-9\b|-SIGKILL\b|-KILL\b)/i,
    reason: "Force-terminates process (kill -9)",
  },
  {
    pattern: /\bStop-Process\b/i,
    reason: "Terminates process (Stop-Process)",
  },
  {
    pattern: /\breg\s+delete\b/i,
    reason: "Deletes Windows registry key (reg delete)",
  },
  {
    pattern:
      /(?:(?:>>?|1>>?)\s*["']?(?:[^\s"'`]*\/)?\.env(?:\.[a-zA-Z0-9_-]+)?(?=["'\s;|&]|$)|(?:>>?|1>>?)\s*["']?(?:~|\$HOME)\/\.ssh(?:\/[^\s"'`]*)?(?=["'\s;|&]|$)|\b(?:tee|cp|mv|touch|Set-Content|Add-Content|Out-File|New-Item)\b[^\n;|&]*(?:(?:^|[\s"'/])\.env(?:\.[a-zA-Z0-9_-]+)?(?=["'\s;|&]|$)|(?:~|\$HOME)\/\.ssh(?:\/[^\s"'`]*)?)|\bsed\b[^\n;|&]*\s-i[^\n;|&]*(?:(?:^|[\s"'/])\.env(?:\.[a-zA-Z0-9_-]+)?(?=["'\s;|&]|$)|(?:~|\$HOME)\/\.ssh(?:\/[^\s"'`]*)?))/i,
    reason: "Writes to sensitive file (.env or ~/.ssh)",
  },
];

const FORCE_GIT_PUSH_REASON = "Force git push";
const GIT_PUSH_REASON = "Pushes commits to remote (git push)";

export function classifyCommandRisk(command: string): CommandRiskAssessment {
  const normalized = typeof command === "string" ? command.trim() : "";
  if (!normalized) {
    return { level: "low", reasons: [] };
  }

  const highReasons: string[] = [];
  for (const rule of HIGH_RISK_RULES) {
    if (rule.pattern.test(normalized)) {
      highReasons.push(rule.reason);
    }
  }

  const mediumReasons: string[] = [];
  for (const rule of MEDIUM_RISK_RULES) {
    if (rule.reason === GIT_PUSH_REASON && highReasons.includes(FORCE_GIT_PUSH_REASON)) {
      continue;
    }
    if (rule.pattern.test(normalized)) {
      mediumReasons.push(rule.reason);
    }
  }

  if (highReasons.length > 0) {
    return {
      level: "high",
      reasons: [...highReasons, ...mediumReasons],
    };
  }

  if (mediumReasons.length > 0) {
    return {
      level: "medium",
      reasons: mediumReasons,
    };
  }

  return { level: "low", reasons: [] };
}
