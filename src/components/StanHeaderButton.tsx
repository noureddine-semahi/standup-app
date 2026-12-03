"use client";

import StanMascot from "@/components/StanMascot";
import { useAssistant } from "@/components/AssistantProvider";
import { useLanguage } from "@/lib/i18n/LanguageProvider";

/** Header entry point for Stan Ding (right inner capsule of the center header capsule). Opens, or refocuses, the one global Assistant. The name shows on desktop; narrower screens show the character alone. */
export default function StanHeaderButton({ className = "" }: { className?: string }) {
  const { openAssistant } = useAssistant();
  const { t } = useLanguage();
  return (
    <button type="button" className={`stan-header-btn ${className}`} onClick={openAssistant} aria-label={t("assistant.title")} title={t("assistant.title")} data-testid="stan-header-btn">
      <StanMascot state="idle" height={38} />
      <span className="stan-header-text">
        <span className="stan-header-name">{t("assistant.title")}</span>
        <span className="stan-header-sub">{t("dashboard.aiAssistant")}</span>
      </span>
    </button>
  );
}
