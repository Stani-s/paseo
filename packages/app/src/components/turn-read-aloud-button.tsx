import { memo, useCallback, useMemo } from "react";
import { Volume2 } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { useReadAloud } from "@/hooks/use-read-aloud";
import {
  useReadAloudPreferencesStore,
  type ChatterboxInferenceDevice,
} from "@/stores/read-aloud-preferences-store";
import { useSessionStore } from "@/stores/session-store";
import { ICON_SIZE } from "@/styles/theme";
import { StyleSheet } from "react-native-unistyles";

const CHATTERBOX_TTS_MODEL_ID = "chatterbox-multilingual-v3";

const styles = StyleSheet.create((theme) => ({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1],
  },
  button: {
    alignSelf: "center",
    padding: theme.spacing[1],
    marginLeft: -theme.spacing[1],
  },
  devicePicker: {
    maxWidth: 132,
  },
}));

interface TurnReadAloudButtonProps {
  serverId: string;
  getContent: () => string;
}

export const TurnReadAloudButton = memo(function TurnReadAloudButton({
  serverId,
  getContent,
}: TurnReadAloudButtonProps) {
  const { t } = useTranslation();
  const controlsEnabled = useReadAloudPreferencesStore((state) => state.readAloudControlsEnabled);
  const chatterboxDevice = useReadAloudPreferencesStore((state) => state.chatterboxDevice);
  const setChatterboxDevice = useReadAloudPreferencesStore((state) => state.setChatterboxDevice);
  const serverInfo = useSessionStore((state) => state.sessions[serverId]?.serverInfo);
  const { available, pending, readText } = useReadAloud(serverId);

  const usesChatterbox = serverInfo?.features?.voiceMode?.tts?.model === CHATTERBOX_TTS_MODEL_ID;

  const deviceOptions = useMemo(
    () =>
      (["cuda", "cpu"] as const).map((value) => ({
        value,
        label: t(`message.actions.readAloudDevice.${value}`),
        disabled: pending,
      })),
    [pending, t],
  );

  const volumeIcon = useCallback(
    (color: string) => <Volume2 color={color} size={ICON_SIZE.sm} />,
    [],
  );

  const handlePress = useCallback(() => {
    void readText(getContent()).catch((error: unknown) => {
      console.warn("[ReadAloud] Failed:", error);
    });
  }, [getContent, readText]);

  const handleDeviceChange = useCallback(
    (device: ChatterboxInferenceDevice) => {
      setChatterboxDevice(device);
    },
    [setChatterboxDevice],
  );

  if (!controlsEnabled || !available) {
    return null;
  }

  return (
    <View style={styles.row}>
      {usesChatterbox ? (
        <View style={styles.devicePicker}>
          <SegmentedControl
            options={deviceOptions}
            value={chatterboxDevice}
            onValueChange={handleDeviceChange}
            testID="read-aloud-chatterbox-device"
          />
        </View>
      ) : null}
      <Button
        testID="turn-read-aloud-button"
        variant="ghost"
        size="sm"
        disabled={pending}
        loading={pending}
        style={styles.button}
        accessibilityLabel={t("message.actions.readAloud")}
        onPress={handlePress}
        leftIcon={volumeIcon}
      />
    </View>
  );
});