import {
  createAssistantSelectionClipboardContent,
  getAssistantSelectionReadAloudText,
} from "./content.web";
import type { MarkdownClipboardContent } from "@/utils/rich-clipboard";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  useContextMenu,
} from "@/components/ui/context-menu";
import { useToast } from "@/contexts/toast-api-context";
import { useReadAloud } from "@/hooks/use-read-aloud";
import { useReadAloudPreferencesStore } from "@/stores/read-aloud-preferences-store";
import { getDefaultMarkdownClipboardEnvironment } from "@/utils/rich-clipboard-default-environment";
import {
  useCallback,
  useState,
  type ClipboardEvent,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { View, type StyleProp, type ViewStyle } from "react-native";

interface AssistantSelectionCopySurfaceProps {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  serverId?: string;
}

interface AssistantSelectionMenuState {
  copyContent: MarkdownClipboardContent | null;
  readText: string | null;
  showReadAloud: boolean;
}

const DISPLAY_CONTENTS: CSSProperties = { display: "contents" };

function AssistantSelectionMenuContent({
  menu,
  pendingRead,
  onCopy,
  onRead,
}: {
  menu: AssistantSelectionMenuState | null;
  pendingRead: boolean;
  onCopy: () => void;
  onRead: () => void;
}) {
  const { t } = useTranslation();
  const hasCopy = Boolean(menu?.copyContent);
  const hasRead = Boolean(menu?.showReadAloud && menu?.readText);
  if (!hasCopy && !hasRead) {
    return null;
  }
  return (
    <ContextMenuContent align="start" minWidth={200} testID="assistant-selection-context-menu">
      {hasCopy ? (
        <ContextMenuItem onSelect={onCopy} testID="assistant-selection-copy">
          {t("common.actions.copy")}
        </ContextMenuItem>
      ) : null}
      {hasCopy && hasRead ? <ContextMenuSeparator /> : null}
      {hasRead ? (
        <ContextMenuItem
          disabled={pendingRead}
          onSelect={onRead}
          testID="assistant-selection-read-aloud"
        >
          {t("message.actions.readAloud")}
        </ContextMenuItem>
      ) : null}
    </ContextMenuContent>
  );
}

function AssistantSelectionCopyBody({
  children,
  style,
  serverId,
  onMenuPrepare,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  serverId?: string;
  onMenuPrepare: (state: AssistantSelectionMenuState | null) => void;
}) {
  const menu = useContextMenu();
  const controlsEnabled = useReadAloudPreferencesStore((state) => state.readAloudControlsEnabled);
  const { available } = useReadAloud(serverId ?? "");
  const readAloudOffered = Boolean(serverId) && controlsEnabled && available;

  const handleCopy = useCallback((event: ClipboardEvent<HTMLDivElement>) => {
    const content = createAssistantSelectionClipboardContent(window.getSelection());
    if (!content) {
      return;
    }

    event.preventDefault();
    event.clipboardData.setData("text/plain", content.plainText);
    event.clipboardData.setData("text/html", content.html);
  }, []);

  const handleContextMenu = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      const selection = window.getSelection();
      const copyContent = createAssistantSelectionClipboardContent(selection);
      const readText = readAloudOffered ? getAssistantSelectionReadAloudText(selection) : null;
      const showReadAloud = readAloudOffered && Boolean(readText);
      if (!copyContent && !showReadAloud) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      onMenuPrepare({ copyContent, readText, showReadAloud });
      menu.setAnchorRect({
        x: event.clientX,
        y: event.clientY,
        width: 0,
        height: 0,
      });
      menu.setOpen(true);
    },
    [menu, onMenuPrepare, readAloudOffered],
  );

  return (
    <div onCopy={handleCopy} onContextMenu={handleContextMenu} style={DISPLAY_CONTENTS}>
      <View style={style}>{children}</View>
    </div>
  );
}

export function AssistantSelectionCopySurface({
  children,
  style,
  serverId,
}: AssistantSelectionCopySurfaceProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const [menu, setMenu] = useState<AssistantSelectionMenuState | null>(null);
  const { pending, readText: readSelection } = useReadAloud(serverId ?? "");

  const handleOpenChange = useCallback((open: boolean) => {
    if (!open) {
      setMenu(null);
    }
  }, []);

  const handleCopySelection = useCallback(() => {
    const content = menu?.copyContent;
    if (!content) {
      return;
    }
    const { richWriter, writePlainText } = getDefaultMarkdownClipboardEnvironment();
    void (async () => {
      try {
        if (richWriter?.supportsHtml()) {
          await richWriter.write({
            "text/plain": new Blob([content.plainText], { type: "text/plain" }),
            "text/html": new Blob([content.html], { type: "text/html" }),
          });
        } else {
          await writePlainText(content.plainText);
        }
        toast.copied(t("common.states.copied"));
      } catch (error: unknown) {
        console.warn("[AssistantSelection] Copy failed:", error);
        toast.error(t("common.errors.unableToCopy"));
      }
    })();
  }, [menu?.copyContent, t, toast]);

  const handleReadSelection = useCallback(() => {
    const text = menu?.readText;
    if (!text || pending) {
      return;
    }
    void readSelection(text).catch((error: unknown) => {
      console.warn("[ReadAloud] Selection read failed:", error);
    });
    window.getSelection()?.removeAllRanges();
    setMenu(null);
  }, [menu?.readText, pending, readSelection]);

  return (
    <ContextMenu onOpenChange={handleOpenChange}>
      <AssistantSelectionCopyBody serverId={serverId} style={style} onMenuPrepare={setMenu}>
        {children}
      </AssistantSelectionCopyBody>
      <AssistantSelectionMenuContent
        menu={menu}
        pendingRead={pending}
        onCopy={handleCopySelection}
        onRead={handleReadSelection}
      />
    </ContextMenu>
  );
}
