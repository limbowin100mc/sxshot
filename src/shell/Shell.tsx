import CaptureBar from "./CaptureBar";
import Sidebar from "./Sidebar";
import Preview from "./Preview";
import SettingsDialog from "./SettingsDialog";
import { useStore } from "../store";

export default function Shell() {
  const settingsOpen = useStore((s) => s.settingsOpen);

  return (
    <div className="sx-shell">
      <CaptureBar />
      <div className="sx-shell__body">
        <Sidebar />
        <Preview />
      </div>
      {settingsOpen && <SettingsDialog />}
    </div>
  );
}
