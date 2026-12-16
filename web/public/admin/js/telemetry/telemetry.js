"use strict";
class PrinterTelemetryView {
  constructor() {
    //this.root = document.getElementById("data");
    //console.log("root: " + this.root);
    //if (!this.root) return;
    //this.id = this.root.dataset.id;
    //console.log("id: " + this.id);
    this.data = document.getElementById("data");
    this.id = this.data.dataset.id;

    this.form = document.getElementById("snmpForm");
    this.bind(); this.load(); this.loadConfig();
    if (window.io) {
      this.socket = io();
      this.socket.on("connect", () => this.badge("Live", "success"));
      this.socket.on("disconnect", () => this.badge("Getrennt", "secondary"));
      ["printer:telemetry", "printer:toner", "printer:paper", "printer:status", "printer:error", "printer:offline"].forEach(event => this.socket.on(event, p => { if (Number(p.printerId) === Number(this.id)) this.load(); }));
    }
  }



  bind() {
    document.getElementById("pollNow").addEventListener("click", () => this.poll());
    this.form.version.addEventListener("change", () => this.toggleV3());
    this.form.addEventListener("submit", e => this.saveConfig(e));
  }

  badge(text, color) { 
    const el = document.getElementById("telemetryConnection"); 
    el.textContent = text; 
    el.className = `badge bg-${color}`; 
  }

  async request(url, options = {}) { 
    const r = await fetch(url, { 
      credentials: "same-origin", 
      headers: { "Content-Type": "application/json", ...(options.headers || {}) }, 
      ...options 
    }); 
    const j = await r.json(); 
    if (!r.ok || j.success === false) 
      throw new Error(j.message || `HTTP ${r.status}`); 

    return j.data; 
  }

  async load() { 

    try { 
      const d = await this.request(`/api/telemetry/${this.id}`); 
      this.render(d); 
    } 
    catch (e) { 
      this.render(null); 
    } 
  }
  async poll() { 
    const b = document.getElementById("pollNow"); 
    b.disabled = true; 
    b.textContent = "Abfrage läuft…"; 

    try { 
      const d = await this.request(`/api/telemetry/${this.id}/poll`, { method: "POST", body: "{}" }); 
      this.render(d); 
    } 
    catch(e) { 
      alert(`SNMP-Abfrage fehlgeschlagen: ${e.message}`); 
    } 
    finally { 
      b.disabled = false; 
      b.textContent = "Jetzt abfragen"; } 
    }

  render(d) {
    const status = document.getElementById("printerStatus"); 
    status.textContent = d ? (d.online ? d.status : "OFFLINE") : "Noch keine Daten"; 
    status.className = `fs-4 fw-bold ${d?.online ? "text-success" : "text-danger"}`;
    document.getElementById("errorCount").textContent = d?.alerts?.length ?? "–";
    const counter = (d?.counters || []).reduce((m,x) => Math.max(m, Number(x.value)||0), 0); 
    document.getElementById("pageCounter").textContent = d?.counters?.length ? 
    counter.toLocaleString("de-DE") : "–";
    document.getElementById("lastPoll").textContent = d?.lastAttemptAt ? `Letzte Abfrage: ${new Date(d.lastAttemptAt).toLocaleString("de-DE")}` : "Noch keine Abfrage";
    document.getElementById("lastSuccess").textContent = d?.lastSuccessAt ? new Date(d.lastSuccessAt).toLocaleString("de-DE") : "–";
    this.renderLevels("tonerPanel", d?.toner?.supplies || [], "description", "percentage");
    this.renderLevels("paperPanel", d?.paper?.trays || [], "description", "percentage");
    const alerts = d?.alerts || []; 
    document.getElementById("alertsPanel").innerHTML = alerts.length ? alerts.map(a => `<div class="telemetry-alert ${(a.level||"").toLowerCase()}"><strong>${this.escape(a.level || "INFO")} · ${this.escape(a.code || "")}</strong><div>${this.escape(a.description || "Unbekannter Fehler")}</div><small>${this.escape(a.location || "")}</small></div>`).join("") : '<span class="text-success">Keine aktiven Fehler gemeldet.</span>';
  }

  renderLevels(id, rows, label, value) { 
    const el = document.getElementById(id); 
    if (!rows.length) { el.innerHTML = '<span class="text-muted">Keine Daten vom Drucker gemeldet.</span>'; 
      return; 
    } 
    el.innerHTML = rows.map(x => { const p = Number(x[value]); 
    const known = Number.isFinite(p) && p >= 0; 
    const pct = known ? Math.max(0,Math.min(100,p)) : 0; 
    const cls = pct <= 10 ? "low" : pct <= 25 ? "medium" : "";

    return `<div class="telemetry-item"><span>${this.escape(x[label] || "Unbekannt")}</span><div class="telemetry-bar"><span class="${cls}" style="width:${pct}%"></span></div><strong>${known ? `${pct}%` : "n/v"}</strong></div>`; }).join(""); 
  }
  
  escape(v) { 
    return String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); 
  }

  toggleV3() { 
    document.querySelectorAll(".snmp-v3").forEach(e => e.style.display = this.form.version.value === "3" ? "block" : "none"); 
    document.getElementById("communityGroup").style.display = this.form.version.value === "3" ? "none" : "block"; 
  }

  async loadConfig() { 
    try { 
      const c = await this.request(`/api/telemetry/${this.id}/snmp`); 
      
      ["version","port","timeout","retries","username","securityLevel","authProtocol","privProtocol","context"].forEach(k => { 
        if (c[k] !== undefined && this.form[k]) 
          this.form[k].value = c[k]; });
         this.toggleV3(); 
    } 
    catch(e) { 
      console.warn(e); 
    } 
  }

  async saveConfig(e) { 

    e.preventDefault(); 
    const f = this.form; 
    const body = Object.fromEntries(new FormData(f).entries()); 
    ["port","timeout","retries"].forEach(k => body[k] = Number(body[k])); 

    try { 
      await this.request(`/api/telemetry/${this.id}/snmp`, { method: "PUT", body: JSON.stringify(body) }); 
      document.getElementById("snmpSaveResult").textContent = "Gespeichert. Starte eine neue Abfrage."; 
      await this.poll(); 
    } 
    catch(err) { 
      document.getElementById("snmpSaveResult").textContent = `Fehler: ${err.message}`; 
    } 
  }
}
document.addEventListener("DOMContentLoaded", () => new PrinterTelemetryView());