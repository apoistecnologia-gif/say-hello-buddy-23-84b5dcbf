import welcome from "@/assets/apoisOfficialWelcomeData";
import "./hml-approved-welcome.css";

// Presentation port of APOIS_CLIENT_APPROVED_ART_V2, source c96395de.
// Existing HML auth and route guard own all authentication and navigation.
export function HmlApprovedWelcome({ onEnter }: { onEnter: () => void }) {
  return (
    <section className="apois-hml-welcome" data-apois-client-welcome-v1 data-apois-approved-branded-car-v2 aria-label="Boas-vindas à APOIS Corridas">
      <div className="apois-hml-welcome-hero">
        <img src={welcome} alt="APOIS Corridas, mobilidade que move você. Viagens seguras, motoristas parceiros, na sua região." />
      </div>
      <div className="apois-hml-welcome-footer" data-apois-enter-safe-area-v2>
        <button type="button" id="apois-corridas-welcome-enter" onClick={onEnter} aria-label="Entrar na minha conta APOIS Corridas">Entrar <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg></button>
      </div>
    </section>
  );
}
