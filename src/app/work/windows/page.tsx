import { VirtualWindowsComputer } from "@/components/virtual-windows-computer";
import { WorkCredentialsPanel } from "@/components/work-credentials-panel";

export default function WindowsComputerPage() {
  return <VirtualWindowsComputer credentials={<WorkCredentialsPanel />} />;
}
