import { requireOptionalNativeModule } from "expo-modules-core";

type ConnectivityModule = {
  getVpnState(): Promise<boolean | null>;
  addListener(
    name: "onVpnChanged",
    listener: (event: { active: boolean | null; routeChanged?: boolean }) => void,
  ): { remove(): void };
};

export const vpnStatus = requireOptionalNativeModule<ConnectivityModule>("HermesConnectivity");
