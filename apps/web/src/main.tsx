import "@fontsource/instrument-serif/latin-400.css";
import "@fontsource/instrument-serif/latin-400-italic.css";
import "@fontsource-variable/dm-sans";
import "./styles.css";
import "./deals.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Link, Route, Switch } from "wouter";
import { Header } from "./components/Header.tsx";
import { Activity } from "./pages/Activity.tsx";
import { Balance } from "./pages/Balance.tsx";
import { Give } from "./pages/Give.tsx";
import { DealPage } from "./pages/DealPage.tsx";
import { Deals } from "./pages/Deals.tsx";
import { Landing } from "./pages/Landing.tsx";
import { NewDeal } from "./pages/NewDeal.tsx";
import { Open } from "./pages/Open.tsx";
import { Receive } from "./pages/Receive.tsx";
import { Send } from "./pages/Send.tsx";

function Lost() {
  return (
    <main className="sky"><section className="panel">
      <h1>Nothing here</h1>
      <p className="hint">This page doesn’t exist. If you were opening a file, scan the code or copy the whole link again.</p>
      <div className="actions"><Link href="/" className="button">Go to Meridio</Link></div>
    </section></main>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root");
createRoot(root).render(
  <StrictMode>
    <Header />
    <Switch>
      <Route path="/" component={Landing} />
      <Route path="/new" component={NewDeal} />
      <Route path="/deals" component={Deals} />
      <Route path="/d" component={DealPage} />
      <Route path="/send" component={Send} />
      <Route path="/o" component={Open} />
      <Route path="/receive" component={Receive} />
      <Route path="/give" component={Give} />
      <Route path="/activity" component={Activity} />
      <Route path="/balance" component={Balance} />
      <Route component={Lost} />
    </Switch>
  </StrictMode>,
);
