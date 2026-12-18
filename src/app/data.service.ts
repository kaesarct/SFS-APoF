import { Injectable, PLATFORM_ID, inject } from '@angular/core';
import { isPlatformServer } from '@angular/common';
import { Firestore, collection, doc, getDoc, getDocs, writeBatch, deleteDoc, setDoc, addDoc, query, where } from '@angular/fire/firestore';
import { FALLBACK_ITALY_REFERENCE, ItalyReference, euroPer100g, findItalyReference, latestGdp, minutesPer100g } from './shared/nutella-math';
import { LeaderboardEntry, buildLeaderboard, cleanUsername, usernameKey, validateMergeUsernames } from './shared/leaderboard';

export interface Rilevazione {
  id?: string;
  paese_it: string;
  paese_en: string;
  area: string;
  data_video: string;
  prezzo_originale: number;
  tasso_cambio: number;
  prezzo_euro: number;
  peso_grammi: number;
  euro_per_100g: number;
  pil_pro_capite_eur: number;
  anno_pil: number;
  minutes_per_100g: number;
  is_human_safari?: boolean;
  nome_utente?: string;
  photo_url?: string;
}

export interface PaeseConfig {
  id?: string;
  paese_en: string;
  paese_it: string;
  currency: string;
  currency_code: string;
  exchange_rate: number;
}

export interface Submission {
  id?: string;
  country: string;
  city: string;
  price: number;
  currency: string;
  euroPrice: number;
  weight: number;
  exchangeRate: number;
  nome_utente?: string;
  nutellaIndexMinutes?: number;
  timestamp: string;
  status: 'pending' | 'approved' | 'rejected';
}

@Injectable({ providedIn: 'root' })
export class DataService {
  private firestore = inject(Firestore);
  // The build-time prerender must not query Firestore: pages are generated with the static JSON fallbacks.
  private isServer = isPlatformServer(inject(PLATFORM_ID));

  private cleanId = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]/g, '_');

  // --- RILEVAZIONI ---

  private rilevazioniCache: Rilevazione[] | null = null;

  async getRilevazioni(force = false): Promise<Rilevazione[]> {
    if (this.isServer) return [];
    if (this.rilevazioniCache && !force) return this.rilevazioniCache;

    const [measSnap, counSnap, areaSnap] = await Promise.all([
      getDocs(collection(this.firestore, 'measurements')),
      getDocs(collection(this.firestore, 'countries')),
      getDocs(collection(this.firestore, 'areas'))
    ]);

    const areasMap = new Map();
    areaSnap.forEach(d => areasMap.set(d.id, d.data()['nome']));

    const countriesMap = new Map();
    counSnap.forEach(d => {
      const cd = d.data();
      countriesMap.set(d.id, {
        nome: cd['nome'],
        areaName: areasMap.get(cd['area_id']) || 'Unknown',
        pil_data: cd['pil_data'] || {}
      });
    });

    this.rilevazioniCache = measSnap.docs.map(d => {
      const data = d.data();
      const p = countriesMap.get(data['paese_id']);

      const euro_per_100g = euroPer100g(data['prezzo_euro'], data['peso_grammi']);

      // Prioritize video PIL (can be named pil_video_eur or pil_pro_capite_eur in db), else get the 2024 GDP
      const dbPil = Number(data['pil_video_eur']) || Number(data['pil_pro_capite_eur']) || 0;
      const pil = dbPil > 0 ? dbPil : (p?.pil_data?.['2024'] || 0);

      const minutes_per_100g = minutesPer100g(euro_per_100g, pil);

      let fallbackName = data['paese_id'] ? data['paese_id'].toString().replace(/_/g, ' ').replace(/\b\w/g, (c: string) => c.toUpperCase()) : 'Unknown';
      let finalPaeseIt = data['paese_it'] || p?.nome || fallbackName;
      let finalPaeseEn = data['paese_en'] || p?.nome || fallbackName;
      let finalArea = data['area'] || p?.areaName || 'Unknown';

      if (finalPaeseIt.toLowerCase() === 'sudan del sud' || finalPaeseIt.toLowerCase() === 'sudan_del_sud') {
        finalPaeseIt = 'Sudan del Sud'; finalPaeseEn = 'South Sudan'; finalArea = 'Africa';
      }
      if (finalPaeseIt.toLowerCase() === 'burundi') {
        finalPaeseIt = 'Burundi'; finalPaeseEn = 'Burundi'; finalArea = 'Africa';
      }
      if (finalPaeseIt.toLowerCase() === 'thailandia' || finalPaeseEn.toLowerCase() === 'thailand') {
        finalPaeseIt = 'Thailandia'; finalPaeseEn = 'Thailand'; finalArea = 'Asia';
      }

      return {
        id: d.id,
        paese_it: finalPaeseIt,
        paese_en: finalPaeseEn,
        area: finalArea,
        data_video: data['data_video'] || '',
        prezzo_originale: data['prezzo_originale'] || 0,
        tasso_cambio: data['tasso_cambio'] || 1,
        prezzo_euro: data['prezzo_euro'] || 0,
        peso_grammi: data['peso_grammi'] || 750,
        euro_per_100g: euro_per_100g,
        pil_pro_capite_eur: pil,
        anno_pil: data['anno_pil_video'] || 2024,
        minutes_per_100g: minutes_per_100g,
        is_human_safari: data['is_human_safari'] === true,
        nome_utente: data['nome_utente'] || '',
        photo_url: data['photo_url'] || ''
      } as Rilevazione;
    });

    return this.rilevazioniCache;
  }

  private italyReference: ItalyReference | null = null;

  /** Italian benchmark from the latest Italian reading: reads only Italy's documents, not the whole collection. */
  async getItalyReference(): Promise<ItalyReference> {
    if (this.isServer) return FALLBACK_ITALY_REFERENCE;
    if (this.italyReference) return this.italyReference;
    try {
      const snap = await getDocs(query(collection(this.firestore, 'measurements'), where('paese_id', 'in', ['italia', 'italy'])));
      this.italyReference = findItalyReference(snap.docs.map(d => {
        const m = d.data();
        return {
          paese_it: m['paese_it'], paese_en: m['paese_en'], data_video: m['data_video'],
          prezzo_euro: Number(m['prezzo_euro']), peso_grammi: Number(m['peso_grammi']),
          pil_pro_capite_eur: Number(m['pil_video_eur']) || Number(m['pil_pro_capite_eur']) || 0
        };
      }));
    } catch (e) {
      console.error('Italy reference unavailable, using fallback', e);
      this.italyReference = FALLBACK_ITALY_REFERENCE;
    }
    return this.italyReference;
  }

  async saveRilevazione(r: Rilevazione): Promise<void> {
    // Write back to the new schema
    const paeseId = this.cleanId(r.paese_en);
    const id = r.id || `${paeseId}_${r.data_video}`;

    // Save minimal data in measurements
    const measureData = {
      paese_id: paeseId,
      paese_en: r.paese_en || paeseId,
      paese_it: r.paese_it || r.paese_en || paeseId,
      area: r.area || 'Unknown',
      data_video: r.data_video,
      prezzo_originale: r.prezzo_originale,
      tasso_cambio: r.tasso_cambio,
      prezzo_euro: r.prezzo_euro,
      peso_grammi: r.peso_grammi,
      pil_video_eur: r.pil_pro_capite_eur,
      anno_pil_video: r.anno_pil,
      is_human_safari: r.is_human_safari === true,
      nome_utente: r.nome_utente || '',
      photo_url: r.photo_url || ''
    };

    await setDoc(doc(this.firestore, 'measurements', id), measureData);
    this.rilevazioniCache = null;
    await this.syncLeaderboard();
  }

  async deleteRilevazione(id: string): Promise<void> {
    await deleteDoc(doc(this.firestore, 'measurements', id));
    this.rilevazioniCache = null;
    await this.syncLeaderboard();
  }

  async updateRilevazioniCalculations(updates: { id: string, euro: number, min: number }[]): Promise<void> {
    const batch = writeBatch(this.firestore);
    for (const u of updates) {
      batch.update(doc(this.firestore, 'measurements', u.id), {
        euro_per_100g: u.euro,
        minutes_per_100g: u.min
      });
    }
    await batch.commit();
    this.rilevazioniCache = null;
  }

  async importRilevazioniFromExcel(file: File): Promise<string> {
    const { read, utils } = await import('xlsx');
    const wb = read(await file.arrayBuffer(), { cellDates: true });
    if (!wb.SheetNames.length) throw new Error('Excel vuoto');
    const rows = utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]) as any[];
    if (!rows.length) throw new Error('Nessun dato nel foglio');

    // Load paesi_config for IT name lookup
    const paesiSnap = await getDocs(collection(this.firestore, 'paesi_config'));
    const enToIt = new Map<string, string>();
    paesiSnap.docs.forEach(d => {
      const p = d.data();
      enToIt.set((p['paese_en'] || '').toLowerCase(), p['paese_it'] || p['paese_en']);
    });

    const ops: { id: string; data: any }[] = [];
    let currentArea = '';

    for (const row of rows) {
      const areaRaw = row['Area Geografica'] || row['Area'] || '';
      if (areaRaw) currentArea = String(areaRaw).trim();

      const paeseEn = String(row['Paese'] || row['Country'] || '').trim();
      if (!paeseEn || paeseEn.toUpperCase() === 'ITALIA') continue;

      const dateRaw = row['Data Video Nic'] || row['Data'] || row['Date'];
      if (!dateRaw) continue;
      const dataVideo = dateRaw instanceof Date
        ? dateRaw.toISOString().split('T')[0]
        : String(dateRaw).trim();

      const prezzoOriginale = parseFloat(row['Prezzo nutella in valuta'] || row['Prezzo Originale'] || 0);
      const tassoCambio = parseFloat(row['Tasso di cambio del video'] || row['Cambio'] || 1);
      const prezzoEuro = parseFloat(row['NUTELLA IN EURO'] || row['Prezzo Euro'] || 0);
      const peso = parseFloat(row['Quantità (g)'] || row['Peso (g)'] || row['Peso'] || 750);
      const pil = parseFloat(row['PIL PRO CAPITE NOMINALE (€)'] || row['PIL pro capite'] || row['PIL'] || 0);
      const annoPil = parseInt(row['Anno del dato pil'] || row['Anno PIL'] || new Date().getFullYear());

      const paeseIt = enToIt.get(paeseEn.toLowerCase()) || paeseEn;
      ops.push({
        id: `${this.cleanId(paeseEn)}_${dataVideo}`,
        data: {
          paese_id: this.cleanId(paeseEn),
          paese_en: paeseEn,
          paese_it: paeseIt,
          area: currentArea,
          data_video: dataVideo, prezzo_originale: prezzoOriginale,
          tasso_cambio: tassoCambio, prezzo_euro: prezzoEuro, peso_grammi: peso,
          pil_video_eur: pil, anno_pil_video: annoPil,
          is_human_safari: row['is_human_safari'] === true || row['Human Safari'] === true || row['Fonte'] === 'Human Safari' ? true : false,
          nome_utente: row['Nome Utente'] || row['Utente'] || row['Caricato da'] || row['Fonte'] || '',
          photo_url: row['Foto URL'] || row['Link Foto'] || row['Photo'] || ''
        }
      });
    }

    for (let i = 0; i < ops.length; i += 400) {
      const batch = writeBatch(this.firestore);
      ops.slice(i, i + 400).forEach(op => batch.set(doc(this.firestore, 'measurements', op.id), op.data));
      await batch.commit();
    }
    this.rilevazioniCache = null;
    await this.syncLeaderboard();
    return `${ops.length} rilevazioni importate.`;
  }

  // --- PAESI CONFIG ---

  private paesiCache: PaeseConfig[] | null = null;

  async getPaesiConfig(force = false): Promise<PaeseConfig[]> {
    if (this.isServer) return [];
    if (this.paesiCache && !force) return this.paesiCache;
    const snap = await getDocs(collection(this.firestore, 'paesi_config'));
    this.paesiCache = snap.docs.map(d => ({ id: d.id, ...d.data() } as PaeseConfig));
    return this.paesiCache;
  }

  async savePaeseConfig(p: PaeseConfig): Promise<void> {
    const id = p.id || this.cleanId(p.paese_en);
    const { id: _, ...data } = p;
    await setDoc(doc(this.firestore, 'paesi_config', id), data);
    this.paesiCache = null;
  }

  async deletePaeseConfig(id: string): Promise<void> {
    await deleteDoc(doc(this.firestore, 'paesi_config', id));
    this.paesiCache = null;
  }

  async seedPaesiConfig(entries: PaeseConfig[]): Promise<void> {
    for (let i = 0; i < entries.length; i += 400) {
      const batch = writeBatch(this.firestore);
      entries.slice(i, i + 400).forEach(e => {
        const id = this.cleanId(e.paese_en);
        batch.set(doc(this.firestore, 'paesi_config', id), {
          paese_en: e.paese_en, paese_it: e.paese_it,
          currency: e.currency, currency_code: e.currency_code,
          exchange_rate: e.exchange_rate
        });
      });
      await batch.commit();
    }
    this.paesiCache = null;
  }

  // --- PUBLIC SUBMISSION ---

  async submitData(data: any): Promise<void> {
    await addDoc(collection(this.firestore, 'submissions'), {
      ...data, timestamp: new Date().toISOString(), status: 'pending'
    });
  }

  async getSubmissions(): Promise<Submission[]> {
    const snap = await getDocs(collection(this.firestore, 'submissions'));
    return snap.docs.map(d => ({ id: d.id, ...d.data() } as Submission));
  }

  async approveSubmission(submission: Submission): Promise<void> {
    if (!submission.id) throw new Error('Submission ID mancante');

    // The public form submits the Italian country name.
    const paeseIt = submission.country || 'Unknown';
    const [{ default: itaToEng }, { default: nutellaData }, existing] = await Promise.all([
      import('./ita-to-eng.json'),
      import('./nutella-data.json'),
      this.getRilevazioni()
    ]);
    const paeseEn = (itaToEng as Record<string, string>)[paeseIt] || paeseIt;
    const paeseId = this.cleanId(paeseEn);
    const gdp = latestGdp((nutellaData.gdp as Record<string, Record<string, unknown>>)[paeseEn]);
    const area = existing.find(r => r.paese_en === paeseEn || r.paese_it === paeseIt)?.area || 'User Submitted';
    const today = new Date().toISOString().split('T')[0];

    // The submission id keeps two approvals for the same country on the same day from overwriting each other.
    const measurementId = `${paeseId}_${today}_${submission.id}`;
    const measurement = {
      paese_id: paeseId,
      paese_en: paeseEn,
      paese_it: paeseIt,
      area,
      data_video: today,
      prezzo_originale: submission.price,
      tasso_cambio: submission.exchangeRate,
      prezzo_euro: submission.euroPrice,
      peso_grammi: submission.weight,
      pil_video_eur: gdp?.value ?? 0,
      anno_pil_video: gdp?.year ?? new Date().getFullYear(),
      is_human_safari: false,
      nome_utente: submission.nome_utente || 'User',
      photo_url: '',
      city: submission.city,
      timestamp: submission.timestamp
    };

    // Save to measurements and update submission status
    const batch = writeBatch(this.firestore);
    batch.set(doc(this.firestore, 'measurements', measurementId), measurement);
    batch.update(doc(this.firestore, 'submissions', submission.id), { status: 'approved' });
    await batch.commit();

    this.rilevazioniCache = null;
    await this.syncLeaderboard();
  }

  async rejectSubmission(submissionId: string): Promise<void> {
    await deleteDoc(doc(this.firestore, 'submissions', submissionId));
  }

  // --- CLASSIFICA ---

  private leaderboardCache: LeaderboardEntry[] | null = null;

  /** Public: reads one precomputed document instead of downloading every measurement. */
  async getLeaderboard(): Promise<LeaderboardEntry[]> {
    if (this.isServer) return [];
    if (this.leaderboardCache) return this.leaderboardCache;
    const snap = await getDoc(doc(this.firestore, 'stats', 'leaderboard'));
    const entries: unknown = snap.exists() ? snap.data()['entries'] : [];
    this.leaderboardCache = (Array.isArray(entries) ? entries : [])
      .filter(e => typeof e?.username === 'string' && Number.isInteger(e?.count) && Number.isInteger(e?.rank))
      .map(e => ({ rank: e.rank, username: cleanUsername(e.username), count: e.count }));
    return this.leaderboardCache;
  }

  /** Admin only (firestore.rules): recounts every measurement and replaces the precomputed document. */
  async refreshLeaderboard(): Promise<number> {
    const snap = await getDocs(collection(this.firestore, 'measurements'));
    const entries = buildLeaderboard(snap.docs.map(d => d.data()['nome_utente']));
    await setDoc(doc(this.firestore, 'stats', 'leaderboard'), { entries, updated_at: new Date().toISOString() });
    this.leaderboardCache = null;
    return entries.length;
  }

  /**
   * Admin only: renames all measurements matching `sourceName` (case/space-insensitive) to `targetName`
   * and rebuilds `stats/leaderboard` in one pass.
   */
  async mergeUsernames(sourceName: string, targetName: string): Promise<{ updated: number; people: number }> {
    const validated = validateMergeUsernames(sourceName, targetName);
    if ('error' in validated) throw new Error(validated.error);

    const { sourceKey, targetName: cleanTarget } = validated;
    const snap = await getDocs(collection(this.firestore, 'measurements'));
    const matchingIds: string[] = [];
    const updatedNames: unknown[] = [];

    for (const d of snap.docs) {
      const rawName = d.data()['nome_utente'];
      if (usernameKey(rawName) === sourceKey) {
        matchingIds.push(d.id);
        updatedNames.push(cleanTarget);
      } else {
        updatedNames.push(rawName);
      }
    }

    if (matchingIds.length === 0) {
      throw new Error(`Nessuna rilevazione trovata per "${sourceName}".`);
    }

    for (let i = 0; i < matchingIds.length; i += 400) {
      const batch = writeBatch(this.firestore);
      matchingIds.slice(i, i + 400).forEach(id =>
        batch.update(doc(this.firestore, 'measurements', id), { nome_utente: cleanTarget })
      );
      await batch.commit();
    }

    const entries = buildLeaderboard(updatedNames);
    await setDoc(doc(this.firestore, 'stats', 'leaderboard'), { entries, updated_at: new Date().toISOString() });
    this.rilevazioniCache = null;
    this.leaderboardCache = null;
    return { updated: matchingIds.length, people: entries.length };
  }

  private async syncLeaderboard(): Promise<void> {
    try {
      await this.refreshLeaderboard();
    } catch (e: any) {
      throw new Error(`Rilevazioni salvate, ma classifica non aggiornata (usa "Aggiorna classifica"): ${e.message}`);
    }
  }
}
