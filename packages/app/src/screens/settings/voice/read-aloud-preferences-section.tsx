import { View } from "react-native";
import { useTranslation } from "react-i18next";
import { SettingsCard, SettingsRow, SettingsSection } from "@/components/settings";
import { Switch } from "@/components/ui/switch";
import { useReadAloudPreferencesStore } from "@/stores/read-aloud-preferences-store";

export function ReadAloudPreferencesSection() {
  const { t } = useTranslation();
  const controlsEnabled = useReadAloudPreferencesStore((state) => state.readAloudControlsEnabled);
  const setControlsEnabled = useReadAloudPreferencesStore(
    (state) => state.setReadAloudControlsEnabled,
  );

  return (
    <View testID="read-aloud-preferences">
      <SettingsSection title={t("settings.voice.readAloud.title")} testID="voice-read-aloud">
        <SettingsCard>
          <SettingsRow
            label={t("settings.voice.readAloud.controls")}
            hint={t("settings.voice.readAloud.controlsHint")}
          >
            <Switch
              value={controlsEnabled}
              onValueChange={setControlsEnabled}
              accessibilityLabel={t("settings.voice.readAloud.controls")}
            />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
    </View>
  );
}
