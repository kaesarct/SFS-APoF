import { Component, inject, OnInit, ChangeDetectorRef, LOCALE_ID, signal } from '@angular/core';
import { CommonModule, DecimalPipe } from '@angular/common';
import { ReactiveFormsModule, FormBuilder, Validators } from '@angular/forms';
import { DataService } from '../data.service';
import nutellaData from '../nutella-data.json';
import { FALLBACK_ITALY_REFERENCE, euroPer100g, latestGdp, minutesPer100g } from '../shared/nutella-math';
import { USERNAME_MAX_LENGTH } from '../shared/leaderboard';


@Component({
  selector: 'app-data-submission',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule],
  providers: [DecimalPipe],
  templateUrl: './link-submission.html',
  styleUrl: './link-submission.css'
})
export class DataSubmission implements OnInit {
  private fb = inject(FormBuilder);
  private dataService = inject(DataService);
  protected italyRef = signal(FALLBACK_ITALY_REFERENCE);
  private cd = inject(ChangeDetectorRef);
  private isEnglish = inject(LOCALE_ID).startsWith('en');

  protected readonly currencyFallback = $localize`:@@submit.form.currencyFallback:valuta`;

  // Data loaded from Firestore
  countries: string[] = [];
  usernameSuggestions: string[] = [];
  protected readonly usernameMaxLength = USERNAME_MAX_LENGTH;
  private currencyMap = new Map<string, { currency: string; code: string; rate: number }>();
  private itaToEngMap = new Map<string, string>();
  private gdpData: any = nutellaData.gdp;

  // Auto-filled fields (not in form, shown as readonly)
  currencyLabel = '';
  currencyCode = '';
  exchangeRate: number | null = null;
  calculatedEuroPrice: number | null = null;

  // Preview result
  nutellaIndexMinutes: number | null = null;
  valoreGdpEur: number | null = null;
  costo100g: number | null = null;

  isSubmitting = false;
  successMessage = '';
  errorMessage = '';

  constructor() {}

  form = this.fb.group({
    country: ['', Validators.required],
    price: [null as number | null, [Validators.required, Validators.min(0.01)]],
    weight: [null as number | null, [Validators.required, Validators.min(1)]],
    city: ['', Validators.required],
    userName: ['', Validators.maxLength(USERNAME_MAX_LENGTH)],
    gdprConsent: [false, Validators.requiredTrue]
  });

  async ngOnInit() {
    this.dataService.getItalyReference().then(ref => this.italyRef.set(ref));
    this.dataService.getLeaderboard()
      .then(entries => { this.usernameSuggestions = entries.map(e => e.username); this.cd.detectChanges(); })
      .catch(e => console.error('link-submission: username suggestions unavailable', e));
    try {
      const remote = await this.dataService.getPaesiConfig();
      if (remote.length > 0) {
        this.countries = remote.map((c: any) => c.paese_it).sort((a: string, b: string) => a.localeCompare(b, 'it'));
        remote.forEach((c: any) => {
          this.currencyMap.set(c.paese_it, { currency: c.currency, code: c.currency_code, rate: c.exchange_rate });
          this.itaToEngMap.set(c.paese_it, c.paese_en);
        });
        this.sortCountriesForDisplay();
        this.cd.detectChanges();
        return;
      }
    } catch (e) {
      console.error('link-submission: Firestore error, using fallback', e);
    }
    // Fallback to local JSON
    const [paesiIta, itaToEng, currencyData] = await Promise.all([
      import('../paesi-ita.json'),
      import('../ita-to-eng.json'),
      import('../currency-data.json')
    ]);
    this.countries = (paesiIta.default as string[]).sort();
    Object.entries(itaToEng.default as any).forEach(([k, v]: any) => this.itaToEngMap.set(k, v as string));
    Object.entries(currencyData.default as any).forEach(([k, v]: any) =>
      this.currencyMap.set(k, { currency: v.currency, code: v.currency_code || '', rate: v.rate })
    );
    this.sortCountriesForDisplay();
    this.cd.detectChanges();
  }

  displayName(itaName: string): string {
    return this.isEnglish ? this.itaToEngMap.get(itaName) || itaName : itaName;
  }

  private sortCountriesForDisplay() {
    if (this.isEnglish) this.countries = [...this.countries].sort((a, b) => this.displayName(a).localeCompare(this.displayName(b), 'en'));
  }

  onCountryChange() {
    const country = this.form.value.country;
    if (!country) { this.resetCurrency(); return; }
    const data = this.currencyMap.get(country);
    if (data) {
      this.currencyLabel = data.currency;
      this.currencyCode = data.code;
      this.exchangeRate = data.rate;
    } else {
      this.resetCurrency();
    }
    this.recalculate();
  }

  private resetCurrency() {
    this.currencyLabel = '';
    this.currencyCode = '';
    this.exchangeRate = null;
    this.calculatedEuroPrice = null;
    this.nutellaIndexMinutes = null;
  }

  onPriceOrWeightChange() {
    this.recalculate();
  }

  private recalculate() {
    const v = this.form.value;
    const price = Number(v.price);
    const weight = Number(v.weight);

    if (!price || !this.exchangeRate) {
      this.calculatedEuroPrice = null;
      this.nutellaIndexMinutes = null;
      return;
    }

    // Auto-convert local price to Euro
    this.calculatedEuroPrice = price / this.exchangeRate;

    if (!weight || !v.country) {
      this.nutellaIndexMinutes = null;
      return;
    }

    // Nutella Index preview
    const engCountry = this.itaToEngMap.get(v.country!) || v.country!;
    const gdp = latestGdp(this.gdpData[engCountry])?.value ?? 0;
    if (gdp <= 0) { this.nutellaIndexMinutes = null; this.valoreGdpEur = null; this.costo100g = null; return; }

    this.valoreGdpEur = gdp;
    this.costo100g = euroPer100g(this.calculatedEuroPrice, weight);
    this.nutellaIndexMinutes = Math.round(minutesPer100g(this.costo100g, gdp) * 100) / 100;
  }

  async onSubmit() {
    if (this.form.invalid || !this.exchangeRate) {
      this.errorMessage = $localize`:@@submit.error.invalidForm:Compila tutti i campi richiesti e seleziona un paese valido.`;
      return;
    }

    this.isSubmitting = true;
    this.errorMessage = '';
    this.successMessage = '';

    // App Check gestisce la protezione reCAPTCHA in modo automatico e trasparente
    this.performSubmit();
  }

  private async performSubmit() {
    try {
      const v = this.form.value;
      const price = Number(v.price);
      const euroPrice = price / (this.exchangeRate ?? 1);

      await this.dataService.submitData({
        country: v.country,
        city: v.city,
        price: price,
        currency: this.currencyCode || this.currencyLabel,
        euroPrice: euroPrice,
        weight: Number(v.weight),
        exchangeRate: this.exchangeRate,
        nome_utente: v.userName || '',
        nutellaIndexMinutes: this.nutellaIndexMinutes
      });

      this.successMessage = $localize`:@@submit.success:Grazie! I tuoi dati sono stati inviati con successo.`;
      this.form.reset();
      this.resetCurrency();

    } catch (e) {
      console.error(e);
      this.errorMessage = $localize`:@@submit.error.sendFailed:Errore durante l'invio. Riprova più tardi.`;
    } finally {
      this.isSubmitting = false;
    }
  }
}
