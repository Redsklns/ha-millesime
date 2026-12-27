# 🍷 Millésime — Cave à vin pour Home Assistant

[![hacs_badge](https://img.shields.io/badge/HACS-Custom-41BDF5.svg?style=flat-square)](https://github.com/hacs/integration)
[![version](https://img.shields.io/github/v/release/Redsklns/ha-millesime?style=flat-square&color=7B1D2E&label=version&sort=semver)](https://github.com/Redsklns/ha-millesime/releases)
[![étoiles](https://img.shields.io/github/stars/Redsklns/ha-millesime?style=flat-square&color=7B1D2E&label=étoiles)](https://github.com/Redsklns/ha-millesime/stargazers)
[![Offrir un verre de vin](https://img.shields.io/badge/🍷_Offrir_un_verre_de_vin-PayPal-7B1D2E.svg?style=flat-square)](https://paypal.me/Redsklns)

**Millésime** transforme Home Assistant en gestionnaire de cave à vin complet : visualisez vos bouteilles dans une scène **3D réaliste**, scannez les étiquettes par **photo**, suivez la valeur de votre collection et tenez un **journal de dégustation**.

Intégration 100 % locale (vos données restent chez vous), pensée **mobile-first** pour un usage quotidien depuis l'application Home Assistant.

---

## ✨ Fonctionnalités

### Visualisation
- **Trois vues** au choix : 🍾 Bouteilles 2D, ⠿ Pastilles, 🧊 **Scène 3D** (WebGL/Three.js) — sélecteur dans ⚙️ Options, mémorisé par appareil
- **Rendu 3D réaliste** : bouteilles modelées par forme (bordelaise, bourguignonne, champenoise avec muselet et bouchon champignon, flûte d'Alsace, ligérienne) — **silhouette choisie sur la fiche ou déduite de la région**, et **dimensions réelles 75 cl par forme** (une flûte d'Alsace 360×⌀60 est réellement plus longue et plus fine qu'une champenoise 310×⌀88, et déborde de la clayette comme en vraie cave) — verre teinté transparent laissant voir la robe du vin, étiquette nominative sur chaque bouteille, ombres de contact douces
- **Casiers configurables** : meuble complet avec étagères internes, 5 essences de bois (chêne, noyer, merisier, grisé, wengé) ou structure en **fer forgé**, montants, pieds, croisillons et toit optionnels
- **Dispositions** : côte à côte, tête-bêche, tête-bêche alterné, quinconce, semi-couché, superposition (2 à 4 niveaux **empilés en pyramide**, comptés depuis la clayette, comme en vraie cave), **casier en X** et **cube en X à losange**
- **Rangement en profondeur** : clayette profonde où une bouteille se loge derrière l'autre, tête-bêche — capacité doublée, et chaque emplacement indique son rang
- **Casier en X** : cube barré d'une croix, quatre compartiments triangulaires, bouteilles vues par le bout et **empilées comme dans le vrai meuble** — 4, 12, 24, 40, 60 ou 84 bouteilles
- **Cube en X à losange** : le cube en X avec un losange qui relie le milieu des côtés — douze compartiments, 4, 24, 60 ou 112 bouteilles
- **Ordre des casiers** 🗄️ : ⚙️ Options › Casiers liste les casiers de chaque cave du haut vers le bas — ▲ ▼ pour les ranger, ⚙️ pour les régler
- **Verrouillage de l'édition** 🔒 : masque les boutons Modifier / Déplacer / Supprimer sur la cave ; mémorisé pour votre compte Home Assistant, sur tous vos appareils
- **Clayettes coulissantes** (3D) : touchez une clayette, elle avance vers vous comme la vraie ; touchez une bouteille, elle sort de son rang avant d'afficher ses informations. Vitesse au choix, ou désactivées, dans ⚙️ Options → Mode d'affichage
- **Espacement des clayettes réglable** ↕️ (60–180 %, vue 3D) : slider dans ⚙️ Options → Mode d'affichage, appliqué en direct
- **Glisser-déposer** (souris ET tactile) : déplacer une bouteille sur une case vide, ou la **permuter** avec une bouteille déjà en place — fonctionne même cave pleine
- **Responsive par largeur de carte** (container queries) : la carte s'adapte à sa colonne, pas à l'écran — utilisable en pleine largeur, demi-colonne ou panneau latéral
- **Drag & drop** en 3D pour déplacer ou permuter les bouteilles
- Vue mémorisée d'une session à l'autre, et configurable via YAML (`default_view`)
- S'adapte au **thème** Home Assistant (clair / sombre) ; couleurs d'accent réglables en YAML (`accent_color`, `header_accent_color`)

### En-tête
- **Trois cases au choix** : bouteilles, casiers, valeur, à boire, places libres, carte des vins, journal ou sélection multiple — ⚙️ Options → 🎨 Personnalisation, mémorisé pour votre compte Home Assistant. Le reste est dans le menu ⋯
- **Température et humidité** de la cave, à toucher pour leur historique

### Gestion des vins
- **Recherche dans la cave** 🔎 : un mot, une année, une région, un cépage, un plat, un mot de vos notes… Les vins trouvés s'affichent en bouteilles debout, et s'éclairent dans la cave d'un toucher
- **Ajout par photo** 📷 : l'IA lit l'étiquette et remplit automatiquement la fiche
- **Recherche par nom** : trouvez n'importe quel vin (nom, producteur, appellation, région, millésime)
- **Estimation de prix** et suivi de la **valeur de la cave** dans le temps (graphique) : le relevé se fait tout seul à chaque changement
- **Prix d'achat et plus-value** 💶 : ce que vous avez payé, séparé de la valeur actuelle, avec les deux courbes dans le temps
- **À racheter** 🛒 : proposée quand vous sortez la dernière bouteille d'un vin ; à partager, ou à envoyer vers une liste de tâches Home Assistant
- **Degré d'alcool** : saisi à la main, ou lu sur l'étiquette par l'IA
- **Formats** : 75 cl, 50 cl, magnum, demi… chaque bouteille rendue à l'échelle dans son emplacement
- **Coup de cœur** ⭐, commentaire par bouteille, fenêtre de dégustation (✅ à boire / ⏳ trop tôt / 🔴 passé l'apogée)
- **Anti-doublon** : impossible de placer deux bouteilles au même emplacement
- **Déplacement d'un casier entier** 📦 en un clic
- **Rafraîchissement des fiches** ♻️ : fusion des doublons et complétion automatique des champs vides
- **Accords mets/vin** 🍽️ : ~900 plats classés par ordre alphabétique — pièces de boucherie nommées (côte de bœuf, onglet, araignée de porc…), poissons, fromages, recettes du monde — plus recherche libre et renfort IA

### Sommelier IA
- **Bouton Sommelier** dans l'en-tête : une seule fenêtre pour choisir quoi ouvrir (accords, envie, apogée, occasions) et quoi acheter (conseil d'achat, opportunité en magasin). Icône au choix dans ⚙️ Options → 🎨 Personnalisation
- **Accord sur le repas complet** 🍷 : entrée / plat / dessert → l'IA choisit 1 à 2 bouteilles **de votre cave** qui couvrent tout le menu, avec conseils de service — et les met en surbrillance dans la cave
- **« Envie de… »** 🍷 : envie d'un bon vin, tout simplement ? Choisissez le **profil aromatique** et/ou la **structure du moment** (Tannique, Souple, Corsé, Léger…), le sommelier propose **une seule bouteille** de la cave au bon profil et à la bonne apogée — **prix affiché** pour trancher. Repli local sans IA
- **Conseil d'achat** 🛒 : audit de l'équilibre de la cave (styles, trous et embouteillages d'apogée) et 5 suggestions précises sous budget, avec région prioritaire facultative
- **Analyse d'opportunité** 🏪 : en magasin, saisissez ou **scannez** la bouteille repérée — verdict doublon/manque, millésime et prix à viser (indicatifs)
- **Profil aromatique** 🌸 : répartition sur les 11 **séries aromatiques œnologiques** (Fruité, Floral, Végétal, Minéral, Épicé, Boisé, Empyreumatique, Animal, Fermentaire, Sous-bois, Évolution), toujours visible sur la fiche, radar aux **axes adaptés à la couleur du vin** ou barres, avec **glossaire ℹ️** intégré pour les non-initiés
- **Structure en bouche** 🍷 : 6 axes de dégustation (Tanins, Corps, Acidité, Gras, Alcool, Persistance) estimés par l'IA, affichés en barres sur la fiche, avec glossaire ℹ️ — et exploités par « Envie de… »
- **IA automatique dans les accords** ✨ : la sélection d'un plat lance directement l'affinage Gemini (désactivable), fenêtre de progression avec **consommation de tokens** et **% du budget quotidien** du free tier Gemini (barre dans ⚙️ Options)

### Carte des vins 🌍
- **Carte du monde de la cave** : les pays dont vous possédez des bouteilles sont colorés par densité, ceux que vous avez bus sans qu'il en reste sont signalés à part. Compteur « pays en cave sur pays du monde »
- **Passeport** : une pastille par pays, drapeau à l'appui, pleine quand il reste des bouteilles, creuse quand il ne reste que le souvenir — survol pour le détail
- **Répartition de la cave** en treemap : surface proportionnelle au nombre de bouteilles, un coup d'œil suffit à voir ce qui domine
- **Vue pays** : le territoire cadré sur lui-même, une punaise par appellation, et la liste des **régions viticoles** à côté
- **Vue région** : zoom sur la région, chaque appellation **nommée** sur la carte — les étiquettes s'écartent d'elles-mêmes pour ne pas se chevaucher — et les domaines de la région en regard
- **Vue domaine** : les millésimes que vous en possédez, et la valeur correspondante
- **Sommelier du pays** : la spécialité viticole du pays et 2 à 3 bouteilles à ouvrir parmi les vôtres
- **Coordonnées par Gemini** : une bibliothèque locale de châteaux, appellations, régions et pays, remplie à la demande (service `update_geo_library` ou case à cocher dans ♻️ Compléter les fiches). Une clé déjà connue n'est jamais redemandée, et toute coordonnée aberrante est écartée

### Apogée & garde
- **Toutes les bouteilles, chacune avec sa courbe de garde** 📈 : montée, plateau, déclin et trait « aujourd'hui ». Type de vin écrit, bouteille 3D, localisation dans la cave d'un toucher
- **Quatre groupes** : dépassés, à boire maintenant, bientôt prêts, à garder — les plus urgents en tête, avec **filtres par couleur et par région**
- **Température de service et carafage** 🌡️ sur la fiche du vin, rappelés au moment de boire
- Fenêtres d'apogée **resserrées et réalistes** générées par l'IA (fini les 2025-2045)

### Mobile & affichage
- **Glisser-déposer tactile** : appui long ~260 ms pour saisir une bouteille, dépôt sur case vide (déplacement) ou occupée (**permutation atomique**, fonctionne cave pleine)
- **Responsive à la largeur de carte** (container queries) : la carte s'adapte à sa colonne, typographie fluide, compatible card-mod (`--fs-base`)
- **3D fiabilisée** : récupération automatique du contexte WebGL, gestion de la rotation d'écran, largeur plafonnée sur grand écran

### Multi-caves
- **Plusieurs caves** dans la même instance : sélecteur dans l'en-tête de la carte, gestion (ajout, renommage, suppression) via ⚙️ Options
- **Capteurs T° / hygrométrie et historique de valeur propres à chaque cave** ; capteurs Home Assistant globaux + par cave (bouteilles, valeur)
- Option YAML `cellar_id` pour épingler une carte à une cave donnée (une carte par pièce/dashboard) ; le journal de dégustation reste commun

### Provenance
- **D'où vient la bouteille** : grande surface, caviste, propriété, foire aux vins, en ligne, cadeau, héritage — menu déroulant pour les statistiques, champ libre pour le nom réel, avec autocomplétion filtrée par type
- **Cadeaux** : choisir « Cadeau » fait apparaître le champ « De la part de », avec autocomplétion sur les donateurs déjà saisis
- **Export CSV** enrichi de la provenance

### Journal & import
- **Journal de dégustation** 📓 : marquez une bouteille comme bue (note ⭐, date, commentaire), elle est archivée avec statistiques (nombre, note moyenne, total dépensé)
- **Import** 📥 : CellarTracker, Vivino, Excel, CSV ou Vinotag — choisissez le fichier sur votre téléphone, vérifiez la liste, importez. Les vins déjà en cave sont repérés, et l'import s'annule d'un bouton

### Intelligence artificielle
- **Google Gemini 3** pour la recherche texte et la lecture de photo (repli automatique sur Gemini 2.5 si indisponible)
- **Open Food Facts** en secours, sans clé requise — 150 000+ vins référencés
- Clé Gemini **gratuite** et optionnelle

---

## 📦 Installation

### Via HACS (recommandé)
1. HACS → ⋮ → **Dépôts personnalisés**
2. Ajoutez `https://github.com/Redsklns/ha-millesime` — catégorie **Intégration**
3. Installez **Millésime**, puis redémarrez Home Assistant
4. **Paramètres → Appareils et services → Ajouter une intégration → Millésime**

### Manuelle
1. Copiez `custom_components/millesime/` dans le dossier `config/custom_components/` de Home Assistant
2. Redémarrez Home Assistant et ajoutez l'intégration — la carte est **intégrée au composant et servie automatiquement**, rien à copier dans `www/`

### Carte Lovelace
La ressource est **enregistrée automatiquement** au démarrage (`/millesime/millesime-card.js?v=…`), avec rechargement automatique à chaque mise à jour — rien à faire.
Ajoutez simplement la carte à votre tableau de bord :
```yaml
type: custom:millesime-card
# Options facultatives :
default_view: 3d          # 2d | dot | 3d
cellar_id: main           # épingle la carte à une cave (multi-caves) ; omis = sélecteur dans l'en-tête
rack_defaults:
  material: chene         # chene | noyer | merisier | grise | wenge | fer
racks:
  Cave principale:
    material: fer
    accent: "#7B1D2E"
```

---

## 🔑 Configuration de la clé Gemini (optionnelle)

1. Créez une clé gratuite sur [aistudio.google.com](https://aistudio.google.com)
2. Renseignez-la à la configuration de l'intégration (ou plus tard via ⚙️)

Sans clé, Millésime fonctionne avec Open Food Facts (recherche par nom et code-barres, sans notes de dégustation IA).

---

## 🛠️ Services disponibles

Gestion des vins (`add_wine`, `update_wine`, `remove_wine`), des emplacements (`add_slot`, `update_slot`, `move_slot`, `remove_slot`), des casiers (`add_rack`, `update_rack`, `remove_rack` — avec `levels` pour la superposition et `cellar_id` pour la cave cible), des caves (`add_cellar`, `remove_cellar`, `rename_cellar`), dégustation (`drink_bottle`, `update_tasting`, `delete_tasting`), maintenance (`refresh_wines`, `update_geo_library`, `value_snapshot`) et import (`import_wines`, `import_undo`, `import_vinotag`). Liste d'achats : `rebuy_add`, `rebuy_update`, `rebuy_remove`. Prix d'achat : `fill_purchase_prices`.

> Les anciens services (`add_bottle`, `add_floor`…) restent acceptés comme alias pour la compatibilité des automatisations existantes.

---

## 🤖 Un projet développé avec l'IA

L'intégralité de Millésime a été conçue et développée en collaboration avec **Claude** (Anthropic), de l'architecture backend Python à la carte Lovelace 3D — une expérience grandeur nature des capacités de l'IA sur un vrai projet logiciel.

---

## 📝 Changelog

*Les 30 derniers jours — l'historique complet est disponible dans les [releases GitHub](https://github.com/Redsklns/ha-millesime/releases).*

### [8.0.3] — 2026-12
- ✨ **L'emplacement visé se voit mieux** — quand vous déplacez une bouteille, l'ombre de la place libre est entourée du même halo doré qu'une bouteille sélectionnée, à la place du rond jaune. Pareil pour une bouteille avec laquelle vous allez permuter, et dans les vues bouteilles et pastilles

### [8.0.2] — 2026-12
Ce que vous avez payé, ce qu'il faut racheter, et votre cave importée depuis une autre application.

- ✨ **Onglet Apogée refait** (merci mrgrlscz) — toutes vos bouteilles, plus seulement dix : chacune avec son vrai visuel, son type écrit en toutes lettres et sa courbe de garde. Quatre compteurs servent de filtres, les plus urgentes sont en tête
- ✨ **Température de service et carafage** — sur la fiche de chaque vin, et de nouveau au moment de « Boire ». Le conseil est déduit de la couleur, de l'âge et des tanins, sans appel à l'IA
- ✨ **À racheter** — quand vous sortez la dernière bouteille d'un vin, Millésime propose de l'ajouter à la liste. Elle se partage, ou s'envoie vers une liste de tâches Home Assistant ; « Acheté » ouvre une fiche déjà remplie. Dans le menu ⋯, et en case d'en-tête si vous le souhaitez
- ✨ **Prix d'achat** — séparé de la valeur actuelle, sur la fiche et dans l'export CSV. La fenêtre « Valeur de la cave » trace les deux courbes et la plus-value ; un vin sans prix d'achat y compte pour sa valeur actuelle
- ✨ **Import CellarTracker, Vivino, Excel et CSV** — le fichier se choisit dans la carte, même sur téléphone. Vous voyez la liste avant d'importer, les vins déjà en cave sont décochés, les bouteilles vont dans un casier « À ranger » ou dans vos places libres, et l'import peut s'annuler. Les exports Vinotag passent aussi par là
- 🐛 **Étiquettes des clayettes profondes** (merci fafane84) — sur une clayette à deux rangées, l'étiquette du casier restait cachée sous la planche

### [8.0.1] — 2026-12
Des couleurs accordées aux nouvelles bouteilles, une sélection qui se voit, et les retouches demandées après la 8.0.0.

- 🎨 **Une palette prise sur la cave** — bordeaux des capsules, chêne des clayettes, laiton des numéros : le bleu du thème Home Assistant ne se mêle plus au rendu 3D. Vues bouteilles et pastilles, liserés des casiers et carte du monde suivent les mêmes teintes, plus profondes et mieux distinctes pour un daltonien. Fonds et textes restent ceux de votre thème. Pour retrouver sa couleur : `accent_color: var(--primary-color)` dans la configuration YAML de la carte
- ✨ **La bouteille sélectionnée est entourée en entier** — un trait doré suit toute sa silhouette, du culot au bouchon, au lieu d'un anneau sur le devant : net pour une sélection multiple ou une recherche, lumineux pour un vin localisé. Même principe en vue bouteilles et en vue pastilles, où la coche qui cachait le goulot disparaît
- 🐛 **L'aperçu ne cache plus la bouteille** — quand un vin a une photo, sa fiche rapide s'agrandissait une fois la photo chargée et recouvrait la bouteille qui venait de sortir. Elle se place maintenant à côté de la bouteille, et la photo se réduit s'il manque de la place
- 🐛 **La clayette ouverte tient en entier dans l'écran** — sur téléphone, avec l'édition des casiers verrouillée, son bord gauche était coupé
- 🐛 **Petites caves à la bonne taille** (merci Usernet) — en vue 3D, une cave de service de trois bouteilles par clayette remplissait toute la largeur de la carte, avec des bouteilles énormes. Ses clayettes gardent maintenant une taille normale et sont centrées ; à partir de six bouteilles de large, rien ne change
- ✨ **Casiers verrouillés, bouton « Ajouter » direct** (merci mrgrlscz) — quand l'édition des casiers est verrouillée, « Un casier » disparaît du menu et « Ajouter » ouvre tout de suite l'ajout d'un vin. Une cave encore sans casier garde le choix, et Options → Casiers permet toujours d'en ajouter un
- 🐛 **Textes lisibles en thème clair** — les mentions dorées, les aides en italique et la légende de la carte du monde se confondaient avec leur fond

### [8.0.0] — 2026-12
La version de Noël : une cave qui s'ouvre sous vos doigts.

- ✨ **Clayettes coulissantes (vue 3D)** — touchez une clayette, sa plaque ou son étiquette : elle coulisse vers vous, le reste de la cave s'assombrit. Touchez une bouteille : sa clayette s'ouvre, la bouteille se soulève de son berceau et s'avance, puis ses informations s'affichent. Rang du fond, pile, vitrine, casier en X ou à losange : chaque bouteille sort comme dans une vraie cave. « Localiser » ouvre la clayette du vin s'il n'est que sur une seule. Vitesse lente ou rapide, ou animation coupée, dans ⚙️ Options → Mode d'affichage
- ✨ **Bouteilles 3D plus réalistes** — verre sombre et brillant pour les rouges et les effervescents, robe translucide pour les blancs, les rosés et les liquoreux, capsules métallisées, vin rempli jusque sous la capsule
- ✨ **Recherche dans toute la cave** — bouton « Chercher » : un ou plusieurs mots dans n'importe quel ordre, sans se soucier des accents ni d'une faute de frappe. Nom, année, région, cépage, casier, format, plat, arôme, notes personnelles… Les vins trouvés apparaissent en bouteilles debout sur une clayette, et un bouton les éclaire tous dans la cave
- ✨ **Un en-tête plus simple, et à votre goût** — trois boutons (Chercher, Sommelier, Ajouter) et trois cases que vous choisissez dans ⚙️ Options → 🎨 Personnalisation. Tout le reste est dans le menu ⋯
- ✨ **Sommelier et « À ouvrir » réunis** — une seule fenêtre : que boire ce soir, et quoi acheter
- ✨ **Degré d'alcool** (demandé par fafane84) — sur la fiche, l'aperçu, dans la recherche et l'export CSV. L'IA le lit sur l'étiquette ; par le nom, elle ne le donne que si elle connaît ce millésime, sans jamais l'inventer
- ✨ **Format 50 cl — 5 dl** (demandé par david_1975)
- ✨ **La valeur de la cave se relève toute seule** à chaque changement, un point par jour. Le bouton « Enregistrer la valeur » reste disponible
- 🐛 **« Touchez ailleurs pour revenir »** — après « Localiser », toucher ailleurs ne faisait rien : la cave restait grisée. C'est réparé, et un bouton « Tout voir » apparaît
- 🐛 Bouchon de la bordelaise : le liège dépassait la capsule d'un millimètre
- 🐛 Glisser-déposer en 3D : la bouteille déposée pivotait légèrement quand le serveur confirmait, et se posait au mauvais rang sur une clayette profonde
- 🐛 Export CSV : le format propre à une bouteille (magnum d'un vin en 75 cl) n'était pas repris
- 🐛 Le service `update_bottle` effaçait le commentaire et le format d'une bouteille en la déplaçant
- 🔧 Réglages du compte : un appareil resté ouvert n'efface plus un réglage fait entre-temps sur un autre
- 🔧 Ménage : fonctions et styles qui ne servaient plus retirés de la carte et du serveur

### [7.6.4] — 2026-12
Vos notes, là où vous regardez.

- ✨ **Notes personnelles sur la fiche rapide et dans la liste des bouteilles** (demandé par Gaet24) — le champ « Notes personnelles » (d'où vient la bouteille, pour quelle occasion…) s'affiche maintenant sur l'aperçu qui s'ouvre en touchant une bouteille, et sous le vin dans la liste « bouteilles ». Seulement quand une note existe : les vins sans note ne changent pas. Les retours à la ligne sont gardés ; une note très longue est raccourcie (5 lignes sur la fiche rapide, 2 dans la liste) et reste entière dans la fiche du vin
- ✨ La recherche de la liste des bouteilles trouve aussi un mot de vos notes (« cadeau », un prénom, un salon…)

### [7.6.3] — 2026-12
Des pays qui se reconnaissent, et la cave dans une bouteille.

- 🐛 **Un pays, quel que soit son nom** — la carte reliait un vin à un pays par son nom exact : « Italy » et « Italie » faisaient deux pays au passeport, « Spain » colorait l'Espagne en « déjà bu » alors qu'elle avait encore des bouteilles, et « US » n'était reconnu nulle part (pas de drapeau, pays non coloré). Chaque pays est maintenant reconnu sous son nom français, anglais, son code (« US », « IT ») ou ses formes courantes (« USA », « UK »…), et affiché sous son nom français. Rien n'est modifié dans vos fiches
- ✨ **Les vins déjà bus d'un pays** — toucher un pays sur la carte, au passeport ou dans la répartition liste aussi les vins de ce pays déjà dégustés, du plus récent au plus ancien, avec date et note. Un pays dont la cave est vide s'ouvre désormais lui aussi. Toucher un vin ouvre sa dégustation, et « ← Carte » ramène à la carte
- ✨ **La répartition de la cave dans une bouteille** — les carrés rouges rendaient illisibles les petits pays (« Espag… », « C.. »). La cave est maintenant une bouteille pleine jusqu'au bouchon de liège, une couche par pays, chacune d'une surface proportionnelle à son nombre de bouteilles ; les petits pays, qui montent dans le goulot, s'y lisent mieux. Une étiquette translucide rappelle le total et le nombre de pays, et la liste à côté donne chaque pays en entier. Au-delà de 8 pays, les derniers se regroupent en « Autres pays » dans la bouteille ; la liste reste complète
- ✨ **♻️ Compléter les fiches : aussi les vins déjà bus** — nouvelle option pour compléter le journal de dégustation (pays d'origine manquant, accords, profil…), avec la même liste de champs que les vins en cave : un champ ajouté plus tard aux fiches sera aussi complété. Champs vides uniquement ; le prix, la note, le commentaire et la date de dégustation ne sont jamais touchés. Un vin présent en cave et au journal, ou bu plusieurs fois, ne coûte qu'une seule requête Gemini
- 🔧 Le bouton « Conseils du sommelier » de la carte s'affichait en bouton blanc par défaut : il reprend le style de la carte

### [7.6.2] — 2026-12
Les piles posées sur la clayette, un troisième cube, une mise à jour qui se voit — et une cave qui ne se perd plus.

- 🔧 **Le fichier de la cave ne peut plus se perdre** — s'il était illisible au démarrage (coupure de courant pendant une écriture, carte SD fatiguée), Millésime repartait d'une cave vide… et l'enregistrement suivant écrasait le vrai fichier. Désormais chaque enregistrement garde la version précédente (`millesime_data.json.bak`), écrit sur le disque avant de remplacer, et au démarrage un fichier abîmé est mis de côté (`.illisible-<date>`) puis la sauvegarde reprise. Sans sauvegarde valable, l'intégration attend et Home Assistant réessaie, plutôt que de montrer une cave vide
- 🔧 **Une modification non enregistrée le dit** — disque plein ou en lecture seule : l'erreur était notée dans le journal et l'écran affichait quand même « fait ». L'action échoue maintenant avec un message clair
- 🔧 **Capteurs de température et d'humidité** — leur association relisait le fichier sur le disque et pouvait effacer une modification faite dans la même seconde. Toutes les lectures se font maintenant en mémoire
- ⚡ **Photos des bouteilles rangées en fichiers** — elles étaient copiées dans le fichier de la cave et renvoyées à chaque affichage : avec quelques dizaines de photos, plusieurs Mo transitaient à chaque action. Elles sont déplacées une fois pour toutes dans `/config/millesime_photos/`, et le navigateur les garde en cache. Comme pour `/local`, leur adresse ne demande pas de connexion, mais chaque nom est l'empreinte de la photo : impossible à deviner
- ⚡ **Une action = un rechargement** — la carte rechargeait toute la cave trois fois après chaque modification. Elle attend maintenant le signal du serveur et ne recharge qu'une fois
- ⚡ **Un relevé de température ne redessine plus la cave** — à chaque nouvelle valeur d'un capteur, toute la carte était reconstruite, 3D comprise (plusieurs secondes sur une tablette). Seules les deux tuiles changent désormais
- ⚡ **3D plus légère** — environ 30 % d'appels de dessin et 40 % de triangles en moins pour une image identique : bouteilles moins découpées là où cela ne se voit pas, muselets et ombres fusionnés
- ⚡ **Carte téléchargée compressée** — 719 Ko → 204 Ko, et un écran déjà à jour ne la retélécharge pas
- 🔒 La clé Gemini n'apparaît plus dans les adresses appelées (elle passe dans un en-tête)

- 🐛 **Superposition : le niveau 1 est celui posé sur la clayette** (signalé par fafane84) — la carte comptait les niveaux d'une pile depuis le haut. En remplissant dans l'ordre, la première bouteille se retrouvait donc en haut de la pile, en l'air au-dessus d'une clayette vide, et le sélecteur affichait le niveau 4 en bas. Tout compte maintenant depuis la clayette : 3D, 2D, pastilles, sélecteur et libellés. À la mise à jour, les emplacements des superpositions sont renumérotés une seule fois : **aucune bouteille ne bouge à l'écran**. Tant que Home Assistant n'a pas redémarré, la carte lit les données à l'ancienne et l'affichage reste juste
- 🐛 **Sélecteur d'emplacements d'une clayette profonde** — il calculait son libellé à sa façon et ignorait la profondeur : il annonçait une « ét. 2 » sur un casier qui n'en a qu'une. Il reprend désormais le libellé de la carte (« niv. 4 · rang arrière · n°1 ») et se dessine comme le casier : le haut de la pile en haut, le rang du fond au-dessus de celui de devant
- 🐛 **Cube en X en 3D : bouteilles entassées** — un cube créé depuis l'éditeur garde les 8 colonnes du formulaire, et la 3D s'en servait : toutes les bouteilles s'empilaient sur quelques points. Un cube n'a pas de colonnes ; la 3D ne lit plus ce champ
- ✨ **Cube en X à losange** (demandé par gerardsamara) — le cube en X auquel quatre montants relient le milieu des côtés : douze compartiments, quatre petits carrés posés en pointe au centre et huit petits triangles contre les parois. Même réseau à 45° et mêmes règles de gravité que le cube en X : chaque bouteille se cale dans le V de son compartiment, jamais en l'air. Tailles : 4, 24, 60 ou 112 bouteilles
- ✨ **Mise à jour à terminer : la carte le dit** — si l'écran affiche encore l'ancienne carte (cache de l'app), un bandeau propose de recharger ; si Home Assistant n'a pas été redémarré, il le rappelle. La version installée s'affiche aussi en bas des ⚙️ Options

### [7.6.1] — 2026-12
Ranger les casiers dans le bon ordre, et un verrou qui tient.

- ✨ **Options › Casiers** (demandé par gerardsamara) — un casier ajouté se rangeait toujours en bas de la cave, et rien ne permettait de le remonter. Une nouvelle ligne des Options liste les casiers de chaque cave, du haut vers le bas : ▲ ▼ les déplacent (leurs bouteilles suivent), ⚙️ ouvre leur réglage puis ramène à la liste. Elle reste accessible casiers verrouillés : le verrou protège la cave d'une fausse manœuvre au doigt, pas les Options. Nouveau service `millesime.reorder_racks`, utilisable aussi en automatisation
- 🔧 **Le verrou des casiers ne s'oublie plus** — il était gardé dans le navigateur, et l'app mobile change d'adresse entre la maison et l'extérieur : chaque adresse ayant sa propre mémoire, le casier se retrouvait déverrouillé. Le réglage suit maintenant votre **compte Home Assistant**, sur tous vos appareils. Un appareil verrouillé avant la mise à jour le reste, et son choix est repris pour le compte
- ✨ **Alerte avant de changer la forme d'un casier rempli** — passer une clayette à deux rangées garde le numéro de chaque bouteille, qui change donc de place à l'écran ; réduire les colonnes ou la taille d'un cube peut laisser des bouteilles sans place visible. L'éditeur le dit désormais avant d'enregistrer, et indique comment garder chaque bouteille à sa place (nouveau casier, puis Sélection › 🚚 Déplacer)

### [7.6.0] — 2026-12
L'étage qui manquait entre un pays et un château.

- ✨ **Vue par région viticole** — la carte descend désormais Monde › Pays › **Région** › Domaine. Cliquez Bordeaux dans la liste d'un pays : la carte se recentre sur ses appellations, chacune **nommée** à côté de sa punaise, et les domaines de la région s'affichent en regard avec leur appellation. C'était l'étage prévu dès la maquette, resté sur le carreau en 7.5.0
- ✨ **Régions déduites de l'appellation** — un vin saisi « Pauillac » sans région est rangé sous Bordeaux tout seul, grâce au référentiel des 1158 appellations déjà embarqué. Rien à ressaisir
- 🔧 **Punaises par appellation au niveau pays** — trois châteaux du même village se superposaient au pixel près à l'échelle d'un pays. Les punaises regroupent maintenant par appellation, et le détail par domaine se lit un étage plus bas
- 🔧 **Étiquettes qui s'évitent** — dans le Médoc, les appellations sont à quelques kilomètres : posées toutes du même côté, les étiquettes se chevauchaient et passaient sur les punaises voisines. Chacune essaie quatre positions et prend la première libre
- 🔧 Le retour remonte d'un seul étage à la fois, et le fil d'Ariane montre les trois niveaux
- ✨ **Rangement sur deux rangées de profondeur** — une clayette profonde accueille une bouteille derrière l'autre, nichées tête-bêche. La capacité double, et chaque emplacement dit son rang : celle du fond ne se sort pas sans bouger celle de devant, autant que la carte le dise. Les casiers existants sont inchangés
- ✨ **Casier en X** (demandé par gerardsamara) — le cube barré d'une croix, avec ses quatre compartiments triangulaires. Ni colonne ni étagère : un cube n'a qu'une taille, et ses quatre compartiments sont le même triangle tourné d'un quart de tour, donc ils tiennent tous autant de bouteilles. Vous choisissez simplement la taille du cube — 4, 12, 24, 40, 60 ou 84 bouteilles. Dans chaque compartiment, les bouteilles forment une pyramide dont la base est contre la paroi extérieure, sur un réseau aligné à 45° sur les bras du X — géométrie relevée au pixel sur la photo d'un casier plein : chaque bouteille se cale dans le V des deux du dessous et les touche, sans toucher ses voisines du même rang. Et la pile tombe : elle repose au sol en bas, se plaque contre la paroi sur les côtés, et décroche de la paroi en haut pour se coincer entre les obliques. Le remplissage suit la même règle — les bouteilles se rangent toujours les unes sur les autres, à partir du point bas du compartiment, jamais une bouteille en l'air avec un trou dessous. Vues par le bout, comme dans le meuble réel, en 2D comme en 3D
- ✨ **Déplacer plusieurs bouteilles d'une cave à l'autre** (demandé par fafane84) — il tient une « zone de stockage » tampon à côté de sa cave rangée et déplaçait ses bouteilles une par une. La sélection multiple savait vendre et retirer ; elle sait maintenant **déplacer**. On choisit le casier d'arrivée dans n'importe quelle cave — chacun annonce ses places libres — et tout part d'un coup
- 🔧 **Un vin présent dans deux caves ne se déplace plus de travers** — la carte ne travaille que sur la cave affichée et raccourcit la liste des emplacements de chaque vin. Dès qu'un vin avait une bouteille dans chaque cave, la position dans cette liste n'était plus l'index connu du backend : déplacer, modifier ou retirer agissait sur **l'autre bouteille**. L'index réel est désormais conservé jusqu'au bout
- 🔧 **Les emplacements occupés d'une autre cave ne passent plus pour libres** — le sélecteur d'emplacement ne comptait que les bouteilles de la cave affichée : un casier plein d'une autre cave s'affichait disponible, et le déplacement échouait à la validation. L'occupation est maintenant lue sur toutes les caves
- 🔧 **Déplacer le contenu d'un casier, toutes caves** — la destination ne listait que la cave courante, et sa capacité était estimée en colonnes × étagères, sans tenir compte de la superposition, de la profondeur ni du casier en X : elle annonçait des places qui n'existaient pas
- 🔧 **Casiers verrouillés : la place des icônes revient aux bouteilles** — les boutons ⚙ 📦 ✕ disparaissaient déjà, mais leur colonne restait réservée, gouttière comprise. Elle est maintenant rendue au casier : une trentaine de pixels sur un casier pleine largeur, et des bouteilles d'autant plus grandes, en 2D, en pastilles comme en 3D

### [7.5.0] — 2026-12
La cave sur une carte, et d'où viennent les bouteilles.

- ✨ **Carte des vins** 🌍 — un bouton dans l'en-tête fait basculer la cave en carte du monde : pays colorés par densité, pays déjà bus mais vides signalés à part, passeport à drapeaux et répartition en treemap. Un clic descend sur le pays — territoire cadré sur lui-même, une punaise par domaine — puis sur le domaine et ses millésimes. La carte vit **dans** la vue, pas dans une fenêtre par-dessus
- ✨ **Sommelier par pays** — la spécialité viticole du pays, et 2 à 3 bouteilles à ouvrir choisies parmi les vôtres
- ✨ **Coordonnées fournies par Gemini** — nouveau service `millesime.update_geo_library`, et une case 📍 dans ♻️ Compléter les fiches. On ne géocode pas une bouteille mais une **clé** (château, appellation, région, pays) : trente Pauillac ne coûtent qu'une entrée, et une clé déjà connue n'est jamais redemandée. Toute coordonnée hors des bornes du globe, posée en 0,0 ou située à plus de 900 km du pays annoncé est **écartée** — sur une carte, une erreur de pays se voit immédiatement
- ✨ **Provenance d'une bouteille** (demandé par Alain sur HACF) — menu déroulant fermé (grande surface, caviste, propriété, foire aux vins, en ligne, cadeau, héritage, autre) doublé d'un champ libre à autocomplétion **filtrée par type** : les cavistes ne polluent pas la liste des foires. Choisir « Cadeau » fait apparaître le champ « De la part de », inchangé depuis la 7.0
- 🔧 **« Cadeau » quitte la liste des Événements** — l'information a déménagé dans la Provenance, et la garder aux deux endroits affichait deux fois le même mot l'un sous l'autre. Événement retrouve son rôle : ce que vous comptez faire de la bouteille (ne pas toucher, à garder, grande occasion…). Les bouteilles déjà saisies en « Événement = Cadeau » se relisent automatiquement comme reçues en cadeau, donateur compris — **aucune migration, aucune donnée perdue** ; leur champ Événement repart simplement à vide à la première modification
- 🐛 **Ligne « De la part de » affichée deux fois** sur la fiche d'un vin reçu en cadeau, la seconde ré-échappant une valeur déjà échappée (`Jean d'Arc` devenait `Jean d&#39;Arc`). Une seule ligne désormais, intégrée à la provenance
- 🔧 Les contours des pays (Natural Earth 1:50 000 000, 240 pays) sont servis **à part** de la carte et chargés uniquement à l'ouverture de la carte du monde : qui ne s'en sert pas ne télécharge rien. Projection Natural Earth calculée dans la carte, donc contours et punaises ne peuvent pas se décaler l'un par rapport à l'autre

### [7.4.0] — 2026-12
Sortir une bouteille maintenant, la noter plus tard.

- ✨ **« ⏳ Noter plus tard »** (contribution [@gsabbe](https://github.com/gsabbe)) — une bouteille se sort souvent avant d'être goûtée, et il fallait pourtant inventer une note sur-le-champ ou renoncer au journal. Le formulaire « J'ai bu » gagne un second bouton : la bouteille quitte la cave immédiatement, note et commentaire attendent. Le bouton 📓 porte alors une pastille avec le nombre de bouteilles en attente, et le journal propose un filtre « ⏳ À noter »
- ✨ **Les dégustations deviennent modifiables** (contribution [@gsabbe](https://github.com/gsabbe)) — une note saisie trop vite ou une date erronée restaient définitives : seule la suppression de l'entrée permettait de corriger. Chaque ligne du journal s'ouvre désormais en édition (note, commentaire, date). Noter une bouteille en attente la sort automatiquement de la file
- ✨ **Bouton « 🍷 Boire » sur la fiche du vin** (contribution [@gsabbe](https://github.com/gsabbe)) — le geste de tous les jours n'avait pas de bouton dédié sur la fiche, et « 🗑 Retirer » effaçait la bouteille sans la garder au journal, sans rien signaler. « Boire » est maintenant là, et « Retirer » renvoie explicitement vers lui

  Côté services : nouveau `millesime.update_tasting`, et `millesime.drink_bottle` accepte `pending_review`, `rack_id` / `slot` pour viser un emplacement précis, et `wine_id` en alias de `bottle_id`. Les automatisations existantes sont inchangées.

### [7.3.2] — 2026-12
Lisibilité sur grand écran, et deux éléments jamais habillés.

- ✨ **Les fenêtres profitent enfin des grands écrans** (contribution [@Pulpyyyy](https://github.com/Pulpyyyy)) — elles restaient figées à 520 px quelle que soit la taille de l'écran. Elles s'adaptent désormais au-delà de 800 px de large, et la liste des bouteilles s'étale franchement. Le mobile est strictement inchangé.
- 🐛 **Boutons et champs plus petits que le texte autour** (contribution [@Pulpyyyy](https://github.com/Pulpyyyy)) — les contrôles de formulaire n'héritent pas de la police par défaut : ils s'affichaient à la taille système (13 px) au milieu d'un texte à 21 px. Mesuré et corrigé.
- 🐛 **Le bouton « Identifier avec mes infos » n'avait aucun style** — introduit en 7.1.9, sa classe CSS n'a jamais existé. Il s'affichait donc en bouton natif du navigateur, fond gris clair et texte noir, au milieu d'une fenêtre sombre. Son texte d'aide était dans le même cas.
- 🐛 **Pastilles d'emplacement démesurées** — avec l'élargissement des fenêtres, les cercles de sélection atteignaient 180 px de diamètre. Leur taille est maintenant plafonnée, en respectant le nombre de colonnes du casier.

### [7.3.1] — 2026-12
Correctif d'affichage sur les casiers tête-bêche.

- 🐛 **Alternance tête-bêche décalée d'une clayette à l'autre** (signalé par uchi317, issue #14) — sur un casier rangé goulot-cul-goulot, la clayette du dessous s'affichait cul-goulot-cul, alors que toutes les étagères sont rangées de la même façon. L'alternance se calculait sur le numéro global de l'emplacement : avec un nombre de colonnes **impair**, la parité basculait au passage à la clayette suivante. Elle repart maintenant de zéro à chaque clayette, dans les trois vues.
  Les casiers à nombre de colonnes **pair** sont inchangés : le calcul y donnait déjà le même résultat. Le damier (tête-bêche alterné et quinconce) continue d'alterner d'une clayette à l'autre, c'est son principe.

### [7.3.0] — 2026-12
Sortie groupée de bouteilles, journal des ventes et cadeaux, transfert de casier entre caves, et verrouillage de l'édition.

- ✨ **Sortir plusieurs bouteilles d'un coup** (contribution [@gsabbe](https://github.com/gsabbe)) — sur un vin présent en plusieurs exemplaires, retirer N bouteilles imposait N allers-retours : cases à cocher sur la fiche, et sélection multiple directement sur la cave pour composer un carton de vins différents. L'opération est atomique : tout passe, ou rien
- ✨ **Journal « Ventes & Cadeaux »** (contribution [@gsabbe](https://github.com/gsabbe)) — il n'existait rien entre « 🍷 J'ai bu » et « 🗑 Retirer » pour tracer une bouteille vendue ou offerte. Le journal gagne un second onglet, avec destinataire, montant de la vente, valeur estimée et commentaire
- ✨ **Transférer un casier d'une cave à l'autre** (contribution [@gsabbe](https://github.com/gsabbe)) — le formulaire du casier indique désormais dans quelle cave il se trouve et permet d'en changer, bouteilles comprises. Jusqu'ici supprimer une cave non vide demandait de vider ses casiers à la main, sans moyen de les déplacer
- ✨ **Verrouillage de l'édition des casiers** (demandé par Usernet) — une fois la cave décrite, les boutons Modifier / Déplacer / Supprimer n'ont plus d'utilité quotidienne et exposent à une fausse manœuvre sur une tablette. Un réglage dans ⚙️ Options les masque. Le réglage est propre à chaque appareil : verrouiller la tablette du salon n'empêche pas de réorganiser la cave depuis son ordinateur *(depuis la 7.6.1, il suit le compte Home Assistant)*

### [7.2.0] — 2026-12
Performances du scan photo, fiabilité 3D et deux correctifs d'affichage signalés sur le forum.

- ⚡ **Scan d'une étiquette : environ 45 s → 3 s** (contribution [@gsabbe](https://github.com/gsabbe)) — la capture ne gelait plus l'écran pendant l'encodage, l'image est redimensionnée à 1024 px avant envoi, et l'ordre des modèles Gemini a été revu avec une mise en quarantaine de 10 min d'un modèle en panne, pour ne pas reperdre le délai à chaque essai
- 🐛 **Ajout par photo depuis la galerie impossible** (contribution [@gsabbe](https://github.com/gsabbe)) — une photo de smartphone récent (12–50 MP) dépassait la limite de 4 Mo du WebSocket de Home Assistant, qui coupait la connexion. L'image est désormais compressée avant l'envoi
- 🐛 **Erreur au démarrage sous Python 3.14** (contribution [@gsabbe](https://github.com/gsabbe)) — `a coroutine was expected, got Future` lors de l'enregistrement du compteur de tokens
- 🐛 **Fichier de données corrompu après une coupure** (contribution [@gsabbe](https://github.com/gsabbe)) — l'enregistrement se fait maintenant par fichier temporaire puis remplacement atomique, sous verrou
- 🐛 **Écran 3D vide sur ordinateur** au-delà d'environ 25 clayettes (contribution [@gsabbe](https://github.com/gsabbe)) — le plafonnement introduit en 7.1.11 ne tenait compte que de la taille maximale de texture, pas du tampon de rendu ni du MSAA sur écran HiDPI. S'y ajoute un **repli automatique en vue 2D** quand l'accélération GPU est absente, au lieu d'un cadre vide
- 🐛 **Boutons de casier invisibles en thème clair** (signalé par gerardsamara, confirmé par mrgrlscz) — en vue 3D, Modifier / Déplacer / Supprimer se confondaient avec leur fond. Les pastilles de la vue 3D sont volontairement sombres quel que soit le thème ; leur texte suivait pourtant la couleur de texte du thème, qui vaut un quasi-noir en thème clair. Contraste mesuré : 1,2:1 — illisible. Couleur désormais fixe, et boutons plus francs
- 🐛 **Vue pastille incohérente avec la 3D** (signalé par Usernet) — la correspondance était inversée : le goulot donnait le gros cercle et la piqûre le petit. C'est maintenant l'inverse, conforme à la 3D et à la réalité (corps ~7,5 cm, goulot ~2,8 cm)

### [7.1.13] — 2026-10
Revue de code Home Assistant (frenck) — réactivité et interface de configuration.

- ⚡ **Home Assistant ne se fige plus pendant un accord mets/vin** : la recherche d'accord lisait le fichier de données directement sur la boucle d'événements. Sur un stockage lent — carte SD d'un Raspberry Pi, montage réseau — c'est tout Home Assistant qui restait suspendu le temps de la lecture, à chaque demande. La lecture est désormais déportée, comme partout ailleurs dans l'intégration
- ⚡ **Trois autres accès disque déportés** : vérification de la présence de la carte au démarrage, et détection du fichier d'import Vinotag (au lancement et à l'appel du service). Un audit automatisé des 61 fonctions asynchrones garantit qu'aucun accès bloquant ne subsiste
- 🏷️ **L'écran de configuration affiche enfin de vrais libellés** : les traductions se trouvaient à la racine de l'intégration, alors que Home Assistant ne les lit que dans un dossier `translations/`. L'installation et les options affichaient donc les noms techniques bruts (`cellar_name`, `gemini_api_key`) au lieu de « Nom de la cave » et « Clé API Gemini ». Anglais et français sont désormais fournis
- 🏷️ **Message d'erreur de clé Gemini corrigé** : il annonçait qu'une clé devait commencer par « AI » — une règle retirée du code depuis longtemps, car les clés Google ne la respectent pas toutes. Il décrit maintenant la vérification réellement effectuée

### [7.1.12] — 2026-08
Publication corrective.

- 🔁 **Republication du correctif de recherche sous un nouveau numéro** : la correction de la recherche de vin avait été intégrée à la 7.1.11 sans changer le numéro de version. Le mécanisme de cache s'appuyant sur ce numéro, les installations déjà en 7.1.11 ne rechargeaient pas le fichier corrigé. Aucune autre modification

### [7.1.11] — 2026-08
Correctif d'affichage 3D sur mobile (grandes caves).

- 🐛 **Recherche de vin inopérante à l'ajout** : la fonction transmettant vos saisies à l'IA était appelée mais n'avait jamais été écrite. Chaque recherche échouait aussitôt, le message « Recherche en cours… » restait affiché indéfiniment et aucun résultat n'apparaissait — rendant l'ajout d'une bouteille impossible par ce chemin. Le bouton « Identifier avec mes infos » était touché de la même façon
- ✅ **La couleur du vin n'est plus transmise à l'IA par défaut** : le sélecteur valant « rouge » d'origine, l'envoyer systématiquement orientait la recherche vers un rouge alors que rien n'avait été choisi
- 🐛 **Casiers manquants en vue 3D sur mobile** : sur une grande cave (13 casiers × 3 niveaux), plusieurs casiers n'apparaissaient pas — et en réduisant l'espacement des clayettes, il en réapparaissait. Cause : la scène demandait un tampon de rendu d'environ 7000 pixels, alors que la quasi-totalité des GPU Android plafonnent à 4096. Le navigateur écrêtait silencieusement le tampon, tronquant le haut de la cave. Les ordinateurs, dont la limite est plus élevée, n'étaient pas concernés — ce qui rendait le défaut invisible côté développeur
- 🐛 **Déplacement impossible en 3D sur ces mêmes caves** : conséquence du même écrêtage. L'image affichée ne correspondant plus à la projection, les appuis et le glisser-déposer tombaient à côté de leur cible
- 🐛 **Déplacement impossible d'un étage à un autre** : sur une grande cave, la scène 3D mesure plusieurs milliers de pixels et l'on ne voit que deux ou trois étages à la fois. Le glisser-déposer exigeant que la bouteille et sa destination soient visibles simultanément, viser un autre étage était matériellement impossible. **La page défile désormais toute seule** quand on approche du haut ou du bas de l'écran pendant un glisser, à une vitesse proportionnelle à la proximité du bord
- ✅ **Le tampon de rendu s'adapte désormais à la limite réelle du GPU** : la finesse du rendu est réduite en premier (imperceptible, et seulement sur les très grandes caves), et un dézoom n'intervient qu'en dernier recours — mieux vaut une cave entièrement visible qu'une cave tronquée

### [7.1.10] — 2026-08
Menus déroulants pour le référentiel viticole.

- 🐛 **Le référentiel de la 7.1.9 était invisible** : les champs Pays, Région, Appellation et Cépages s'appuyaient sur des listes de suggestions qui n'offraient aucun repère — ni flèche, ni indication — et n'apparaissaient qu'après avoir commencé à taper. Beaucoup d'utilisateurs ne pouvaient tout simplement pas savoir qu'un référentiel de 1158 appellations existait
- ✅ **De vrais menus déroulants**, avec leur flèche, affichant directement les choix possibles. Sur mobile, le sélecteur natif s'ouvre en molette, bien plus confortable
- ✅ **La saisie libre est préservée** : une option « ✏️ Autre (saisir)… » ouvre un champ texte pour une appellation ou un cépage absent du référentiel. Une valeur déjà enregistrée hors référentiel reste affichée et modifiable
- ✅ **Cascade et déductions inchangées** : le pays filtre les régions, la région filtre les appellations, et choisir une appellation renseigne toujours automatiquement sa région et son pays
- ✅ **Cépages** : le menu ajoute directement le cépage choisi aux étiquettes, sans étape intermédiaire

### [7.1.9] — 2026-08
Saisie complète, référentiel viticole mondial et vérification des propositions de l'IA.

- 🐛 **Champs Région, Pays, Notes de dégustation et Accords enfin saisissables** : ils existaient mais étaient *invisibles*, réservés au remplissage automatique. Quand le scan échouait ou que la clé IA n'était pas configurée, ces informations devenaient impossibles à renseigner
- ✨ **Référentiel viticole mondial** : 16 pays, 140 régions et 1158 appellations en autocomplétion, en cascade — le pays filtre les régions, la région filtre les appellations. Choisir une appellation renseigne automatiquement sa région et son pays. La saisie reste toujours libre
- ✨ **Nouveau champ Cépages** : plusieurs cépages par vin (assemblages), avec une liste de référence de 277 cépages du monde
- ✨ **Producteur autocomplété** depuis les vins déjà présents dans votre cave
- ✨ **Recherche enrichie par vos saisies** : appellation, producteur, millésime et région sont transmis à l'IA pour qu'elle identifie le bon vin. Nouveau bouton « Identifier avec mes infos » quand il n'y a rien à taper
- ✨ **Vérification des propositions** : l'IA n'écrase plus silencieusement vos saisies. En cas d'écart significatif — millésime différent, appellation incompatible, ou prix s'écartant de plus de 30 % — un écran présente les deux versions et vous tranchez, champ par champ. Vos saisies sont pré-sélectionnées par défaut
- 🐛 **Déplacement des bouteilles impossible en vue 3D** : les emplacements vides des couches supérieures, masqués depuis la v7.1.2 mais rendus temporairement détectables pour rester tappables, pouvaient se trouver devant une bouteille et lui voler le clic — le glisser-déposer ne démarrait alors jamais. Le ciblage donne désormais la priorité à ce qui est réellement visible
- 🧹 **Référentiel unifié** : deux listes de référence coexistaient avec des classements divergents. Elles sont fusionnées sans perte en une source unique

### [7.1.8] — 2026-08
Fiabilisation complète des fonctions IA, d'après les retours de la communauté.

- 🐛 **« parse_error » à la recherche de vin (7.1.7)** : Gemini répondait parfaitement, mais la réponse dépassait le budget de sortie et arrivait **coupée en plein milieu** — le JSON était alors rejeté en bloc. Cause : la recherche réclamait 6 vins × 16 champs, dont deux profils détaillés, dans un budget beaucoup trop juste
- ✅ **Schéma allégé pour la recherche et le scan photo** : le profil aromatique et la structure ne sont plus demandés lors de l'identification. Vérification faite de bout en bout, **ils n'étaient de toute façon jamais enregistrés** par l'ajout d'un vin — générés puis jetés, ils consommaient inutilement quota, temps de réponse et budget. Ils restent demandés, en schéma complet, par « ♻️ Compléter les fiches », seul chemin qui les enregistre réellement
- ✅ **Budgets de sortie relevés partout** (recherche, photo, accords, sommelier, estimation de prix) — ce plafond n'est pas facturé, seul le texte produit l'est
- ✅ **Réponse coupée désormais récupérée** : les vins complets sont servis au lieu de tout perdre pour un dernier résultat tronqué
- 🐛 **« service_unavailable » persistant sur le scan photo** : le réessai sans le réglage de raisonnement ne se déclenchait que sur une erreur 400, alors que Google répond parfois 500 sur un paramètre non supporté — l'appel échouait alors sur tous les modèles. Le réessai couvre maintenant les deux cas
- ✅ **Diagnostic** : la cause d'arrêt de la réponse (`finishReason`) est désormais journalisée sur tous les chemins ; une réponse coupée n'est plus confondue avec un bug de format
- 🍷 **Accords sur un menu complet** : le sommelier proposait un vin par service (jusqu'à 3 bouteilles) au lieu d'en minimiser le nombre, et renonçait parfois faute d'accord parfait. Il vise maintenant **une seule bouteille polyvalente, deux au maximum**, et propose toujours le meilleur choix disponible en signalant sa réserve

- 🐛 **Entités « fantômes » dans Home Assistant** : les capteurs d'une cave supprimée restaient inscrits au registre (« cette entité n'est plus fournie par l'intégration »). Leur cycle de vie est désormais symétrique — une cave disparue voit ses capteurs retirés automatiquement, au démarrage et à chaque modification. Les capteurs globaux ne sont jamais touchés
- 🐛 **Régions en double** (« Vallée de la Loire » et « Vallée De La Loire ») : la liste des bouteilles regroupe maintenant les graphies d'une même région en **une seule section**, en affichant la variante la plus fréquente. À l'ajout comme à l'édition, une région saisie s'aligne automatiquement sur la graphie déjà utilisée en cave — plus de nouveaux doublons, et aucune fiche existante modifiée
- ✨ **Transfert de bouteilles entre caves** : le menu de déplacement liste désormais les casiers de **toutes** les caves, groupés par cave. L'emplacement d'une bouteille rangée ailleurs est préfixé du nom de sa cave
- 🐛 **Contenu tronqué en vue 3D** : le cadrage vertical se calculait sur la hauteur de la scène en coordonnées monde, alors que la caméra la regarde inclinée — une scène profonde occupe à l'écran plus de hauteur que sa hauteur réelle, et le haut du casier était rogné. Le cadrage est maintenant calculé dans le repère de la caméra, et ne peut que s'élargir (aucun affichage correct n'est modifié)
- 💬 **Message caméra clarifié** : l'accès direct à l'appareil photo est réservé aux connexions sécurisées (https) — une restriction des navigateurs, pas un défaut de Millésime. Le message l'explique et rappelle que le scan par la galerie fonctionne

### [7.1.7] — 2026-07
Retrait d'une bouteille à l'unité.

- 🐛 **Impossible de retirer une seule bouteille sans la marquer « bue »** : dans Millésime, un vin est une fiche unique accompagnée de N emplacements (= N bouteilles physiques), et le bouton « Retirer » supprimait toujours la fiche entière, donc tous les exemplaires
- ✅ **Choix au retrait** : sur un vin possédant plusieurs bouteilles, « Retirer » propose désormais la liste des emplacements — on retire celui que l'on veut, les autres restent en cave — ou la suppression complète du vin. Un vin à une seule bouteille conserve la suppression directe
- ✅ **Retrait depuis un emplacement** : la fenêtre d'édition d'une bouteille (via son badge d'emplacement) reçoit un bouton « Retirer » ciblant précisément cette bouteille
- ℹ️ Ce retrait n'ajoute rien au journal de dégustation : pour conserver la trace d'une bouteille bue, utilisez toujours « Bue »

### [7.1.6] — 2026-07
Suite du correctif IA : lecture des réponses Gemini rendue robuste.

- 🐛 **`parse_error` sur les accords et le sommelier** : le code lisait uniquement la **première partie** de la réponse Gemini. Or, quand le modèle raisonne, cette première partie peut être une partie de réflexion ou une partie au texte vide (porteuse de la signature de raisonnement) — on récupérait alors une chaîne vide, illisible
- ✅ **Lecture de toutes les parties** de la réponse, en écartant celles de réflexion, avec tolérance aux blocs ```json, aux préfixes « THOUGHT: » et au texte parasite autour du JSON
- ✅ **Budgets de sortie relevés** (menu 1024 → 2048, envie 512 → 1024, opportunité 768 → 1536, audit 1536 → 2560) : la génération 3 ne permettant pas de couper totalement le raisonnement, une marge évite les réponses coupées
- ✅ **Nouveau code `truncated`** : une réponse coupée par la limite de tokens n'est plus confondue avec une réponse illisible, et le message invite à simplifier la demande

### [7.1.5] — 2026-07
Correctif majeur des fonctions IA (« IA indisponible » sur les accords, le sommelier et l'estimation de prix).

- 🐛 **Cause identifiée** : depuis la 7.1.3, le modèle par défaut est `gemini-2.5-flash`, dont le mode « raisonnement » (*thinking*) est actif par défaut. Les tokens de réflexion sont décomptés du budget de sortie **et** allongent fortement la réponse — d'où des réponses tronquées et des délais dépassés signalés comme « service indisponible »
- ✅ **Thinking désactivé** sur tous les appels (extractions structurées courtes : aucun raisonnement long nécessaire), avec le réglage adapté à chaque famille de modèle
- ✅ **Délais augmentés** (accords 20 → 45 s, photo 30 → 45 s, recherche 15 → 30 s, sommelier 25 → 40 s)
- ✅ **Estimation de prix réparée** : la sortie était plafonnée à 32 tokens, entièrement consommés par la réflexion avant d'écrire le prix (256 tokens désormais)
- ✅ **Appels IA unifiés** : une seule fonction centrale gère le repli de modèle, les réessais et les erreurs — fini les cinq boucles divergentes
- ✅ **Messages d'erreur précis** : « service indisponible » masquait trois pannes différentes, désormais distinguées — `no_model` (la clé n'a accès à aucun modèle), `timeout` (délai dépassé) et panne serveur
- ✅ **Auto-récupération** : si la découverte des modèles a échoué au démarrage, elle est relancée automatiquement au premier échec au lieu de rester bloquée jusqu'au redémarrage

### [7.1.4] — 2026-07
Silhouette bordelaise affinée.

- 🍾 **Épaule bordelaise redessinée d'après une bouteille réelle** : profil extrait au pixel près d'une photo de bordelaise standard, épaule en **arrondi doux et continu** (descente progressive du fût vers le col, sans cassure) au lieu de l'ancienne transition trop courte
- 🍾 **Capsule fine** : la capsule épouse désormais le goulot au ras du verre, sans surépaisseur (fini le renflement visible)

### [7.1.3] — 2026-07
Correctif critique du remplissage par IA (scan photo et recherche).

- 🐛 **Erreur 404 « service_unavailable » sur tous les modèles Gemini** : les noms de modèles étaient codés en dur et n'existaient pas sur toutes les clés API, cassant le scan photo et la recherche. L'intégration **découvre désormais dynamiquement** les modèles réellement disponibles pour la clé de l'utilisateur (au démarrage et à chaque changement de clé), et choisit automatiquement le meilleur pour le texte et la vision. Repli sur les modèles stables (2.5 flash) si la découverte échoue

### [7.1.2] — 2026-07
Correctifs de rendu et d'ergonomie.

- 🐛 **Surbrillance des Occasions** : ouvrir la fiche d'un vin lève désormais aussi le filtre d'occasion (les bouteilles grisées reviennent à la normale) — plus seulement la localisation d'une bouteille
- 🐛 **Superposition** : suppression de la trace sombre résiduelle des emplacements vides des couches supérieures (les silhouettes masquées écrivaient dans le tampon de profondeur et occultaient le fond) — masquage réel `visible=false`, les emplacements restent tappables et réapparaissent pendant un glisser/déposer
- 🍾 **Bordelaise** : col allongé et **capsule longue (48 mm)** façon cru de garde, calqués sur des bouteilles réelles — encombrement et 5 autres formes inchangés

### [7.1.1] — 2026-07
Correctif critique de la 7.1.0.

- 🐛 **Carte figée au chargement** : la refonte des profils de bouteilles avait supprimé par erreur trois définitions (`TYPE_SHAPE`, `REGION_SHAPES`, `shapeKindOf`) encore utilisées — `ReferenceError` au premier rendu, vues 2D/3D bloquées. Réinstallées et validées par un harnais d'exécution complet (Three.js réel + DOM) désormais systématique avant chaque livraison

### [7.1.0] — 2026-07
Version fonctionnelle majeure : profil de Structure, nomenclature œnologique, header refondu, profils de bouteilles aux dimensions réelles.

- **🍷 Structure en bouche** : nouveau champ `structure_profile` par vin (6 axes de dégustation : Tanins, Corps, Acidité, Gras, Alcool, Persistance, 0–100), généré par « Compléter les fiches », affiché sur la fiche du vin (barres à la couleur du type) et exploitable dans « Envie de… »
- **« Envie de… » enrichie** : deuxième rangée de critères **Structure** (Tannique, Souple, Corsé, Léger, Vif & frais, Rond & moelleux, Puissant, Long en bouche) cumulable avec les arômes ; repli local scorant sur les vraies données de structure. 🐛 Corrige la fermeture intempestive de la fenêtre à chaque sélection de critère (conflit de classe avec les Occasions)
- **Nomenclature experte** : les familles aromatiques adoptent les séries œnologiques (Empyreumatique, Fermentaire, Sous-bois, Évolution remplacent Grillé, Lacté, Terreux, Tertiaire) — rétro-compatibilité totale des profils existants ; prompts IA mis à jour
- **Glossaires ℹ️** : définitions d'une ligne dépliables sur les sections Arômes et Structure de la fiche et sur les deux rangées de « Envie de… »
- **Header refondu** : « À ouvrir » remonte dans la rangée d'actions (rouge, à gauche du Sommelier) ; « + Casier » et « + Vin » fusionnés en « ➕ Ajouter » (gris, menu à deux choix) ; les deux rangées du header partagent la même hauteur ; la rangée capteurs (T°/hygrométrie) s'étend sur toute la largeur
- **🎨 Personnalisation** : nouveau sous-menu dans ⚙️ Options — choix de l'icône des boutons « À ouvrir » (tire-bouchon, bouteille, bouchon) et « Sommelier » (nœud papillon, grappe, verre), appliqué en direct et mémorisé par appareil
- **Profils de bouteilles recalculés sur dimensions réelles 75 cl** : chaque forme a désormais SON rayon et SA longueur (bordelaise 300×⌀75, bourguignonne 295×⌀80 sans épaule, champenoise 310×⌀88, flûte d'Alsace 360×⌀60 qui déborde légèrement de la clayette comme en vraie cave, ligérienne 310×⌀73, provençale 300×⌀72) — cotes d'accessoires (capsule, bouchon, collerette, muselet, étiquette) recalées au millimètre, appliqué à toutes les vues (3D toutes orientations, 2D, fantômes)
- **Superposition** : les silhouettes des emplacements vides des couches supérieures sont masquées au repos (elles gênaient la lecture) et réapparaissent le temps d'un glisser/déposer ; les emplacements restent tappables

### [7.0.2] — 2026-07
Affinage visuel : bordelaises fidèles, rouge Millésime partout, espacement réglable.

- **Rendu des bouteilles refondu (toutes les vues)** : bordelaise **par défaut** pour rouges et blancs (fût droit ~60 %, épaule haute et courte, profil calé sur une 75 cl réelle) ; **silhouette déduite de la région** quand la fiche ne précise rien (bourgogne/rhône → bourguignonne, alsace → flûte, sauternes → bordelaise) ; bouteilles affinées (rayon 0,43 → 0,41) pour des proportions réalistes. Corrige au passage un bug silencieux : le choix manuel de forme n'était **jamais appliqué en vue 3D**
- **Rouge Millésime partout** : bouton Sommelier (fond `#7B1D2E`, icône verre SVG blanche), sous-menus, chips et boutons « Envie de… » — fin du violet. Boutons pleine largeur harmonisés (42 px, rayon 10) : « Envie de… trouver mon vin », « Choisir dans ma cave », audits Sommelier
- **Options réorganisées** : actions cliquables en haut, réglages à choix en bas ; **nouveau slider « Espacement des clayettes »** (60–180 %) intégré à Mode d'affichage, visible en vue 3D uniquement, appliqué en direct et mémorisé par appareil
- **Vue 3D** : rails ⚙/📦/✕ **ancrés au bord droit de la carte** (compensation du centrage desktop), zone réservée réduite de 48 → 40 px au profit de la largeur des clayettes

### [7.0.1] — 2026-07
Sommelier dans le header, « Envie de… », budget de tokens, filtres de garde.

- **« Envie de… »** : nouvel onglet dans « À ouvrir » — profil aromatique souhaité (+ couleur) → l'IA propose **une bouteille** de la cave, prête à boire, avec **prix affiché** ; repli local sans clé. Nouveau websocket `craving`
- **Sommelier IA dans le header** : le sélecteur de vue migre dans ⚙️ Options, remplacé par un bouton d'accès direct
- **Budget de tokens** : barre de consommation quotidienne avec **% du budget estimé** du free tier Gemini (constante ajustable `GEMINI_FREE_TIER_DAILY_BUDGET`), rappelé sur la fenêtre de progression IA et la complétion des fiches
- **Profil de garde** : filtres **couleur** et **région** ; le top priorités inclut les **apogées dépassées avec leur année réelle** (« avant 2020 ⚠️ »)
- **Profil aromatique toujours visible** sur la fiche (plus de dépliant), radar aux **axes adaptatifs par couleur de vin**, polygone à la couleur du type
- **Surbrillance** : ouvrir la fiche d'un vin quitte la surbrillance en cours (c'était la seule sortie manquante)
- **Superposition en pyramide** : les couches supérieures reposent dans les creux (décalage d'un demi-entraxe), silhouettes des emplacements vides atténuées
- **Rails 3D alignés** entre casiers de largeurs différentes ; sous-menus « Un plat / Menu complet » et « Conseil d'achat / Opportunité » au format standard
- **Appareil photo** : `getUserMedia` tenté sur tous les appareils, messages de diagnostic explicites (HTTP non sécurisé / permission refusée) avant le repli galerie

### [7.0.0] — 2026-07
Version majeure : sommelier IA complet + refonte mobile. Merci à **Pulpyyyy** (PR #6, portée et fusionnée) et **aldoushx** (concepts sommelier de ha-cellier-ia, réimplémentés — prompts et code réécrits, aucune consultation de site externe).

- **Sommelier IA** : accord sur le repas complet (3 champs Entrée/Plat/Dessert, 1-2 bouteilles de la cave choisies, surbrillance dans la cave), conseil d'achat (audit + 5 suggestions sous budget/région), analyse d'opportunité en magasin (avec scan d'étiquette réutilisé). Nouvelle fenêtre 🧠 Sommelier dans ⚙️ Options
- **Profil aromatique** : 11 familles par vin (rempli par « Compléter les fiches »), graphique radar ou barres au choix (réglage dans ⚙️ Options), section repliable dans la fiche
- **IA automatique dans les accords** : plus de bouton « Affiner » — le résultat local s'affiche instantanément et l'IA l'affine dans la foulée (interrupteur dans ⚙️ Options)
- **Fenêtre de progression IA universelle** : étapes nommées, tokens de l'appel + cumul du jour (compteur remis à zéro à minuit, visible dans ⚙️ Options)
- **Apogée** : fenêtres resserrées par le prompt IA (largeur réaliste selon le potentiel de garde, jamais plus de 12 ans d'écart) ; nouvelle option « Resserrer les fenêtres trop larges » dans Compléter les fiches pour corriger les vins déjà enregistrés ; états corrigés (fin de fenêtre proche = à boire en priorité), top 10, graphique de garde en segments dans un dépliant
- **Mobile (PR #6)** : glisser-déposer tactile, permutation atomique `swap_slots` (cave pleine OK), responsive container queries, typo fluide, récupération WebGL, rotation d'écran
- Nouveaux websockets `pair_menu`, `audit_cellar`, `opportunity`, `ai_usage` ; nouveau service `swap_slots` ; `refresh_wines` et `import_vinotag` désormais documentés dans `services.yaml`

### [6.9.3] — 2026-07
Correctif d'affichage de la fenêtre Options.

- **Tuile « Repères 3D » décalée à droite** : le modal (monté hors shadow root) n'avait pas de règle `box-sizing` universelle — les `<div>` en `width:100%` + padding débordaient à droite, contrairement aux `<button>`. Règle `box-sizing:border-box` scopée au modal + explicite sur les tuiles, débordement horizontal verrouillé (`overflow-x:hidden`) ; corrige aussi le même défaut latent dans la fenêtre « Gérer les caves »
- **Mise en forme de la tuile Repères 3D** : le sélecteur Étiquette/Bulle/Les deux occupe désormais toute la largeur de la tuile, sous le titre, au lieu d'être indenté sous le texte

### [6.9.1] — 2026-07
Multi-caves, disposition « Superposition », refonte des accords mets/vin.

- **Multi-caves** : plusieurs caves dans la même instance HA, migration automatique de la cave existante. Sélecteur dans l'en-tête, fenêtre « Gérer les caves » dans ⚙️ Options, option YAML `cellar_id`, capteurs T°/hygro et historique de valeur **par cave**, capteurs HA par cave créés dynamiquement. Nouveaux services `add_cellar` / `remove_cellar`
- **Disposition « Superposition »** : 2 à 4 niveaux de bouteilles par clayette (capacité = colonnes × étagères × niveaux), rendu 3D avec une planche par étagère physique et libellés `ét. X · niv. Y · n°Z`
- **Accords mets/vin refondus** : famille « Styles de cuisine » supprimée, combinaisons génériques remplacées par ~75 **pièces de boucherie nommées** (côte de bœuf, onglet, hampe, araignée, pluma, souris d'agneau…) dans 6 nouvelles catégories, **tri alphabétique** des catégories et des plats — 913 plats au total
- **Fenêtre Options harmonisée** : le sélecteur des Repères 3D est intégré à sa tuile, plus de débordement sur mobile
- **Correctifs** : appareil photo Android — repli `getUserMedia` (la carte ouvre elle-même la caméra dans un modal si la WebView ignore l'attribut `capture`, issue #7) ; le choix des capteurs n'est plus écrasé par le service suivant (cache mémoire synchronisé) ; les capteurs HA bouteilles/valeur/casiers lisaient des clés obsolètes et retournaient 0

### [6.9.0] — 2026-07
Fenêtre Options, vue 3D par défaut, carte pleine largeur, appareil photo Android et 1000+ accords.

- **Fenêtre Options dédiée** : le menu repliable sous l'en-tête est remplacé par une vraie fenêtre (bouton ⚙️) regroupant Compléter les fiches, Capteurs, Import et Repères 3D. La barre de progression de la complétion s'affiche désormais sous l'en-tête de la carte
- **Vue 3D par défaut** : à la première installation, la carte s'ouvre en vue 3D. La dernière vue choisie reste bien sûr mémorisée
- **Carte pleine largeur** : dans le tableau de bord (disposition « sections »), la carte occupe désormais toute la largeur par défaut et reste redimensionnable (minimum 6 colonnes) — bien plus confortable sur PC
- **Appareil photo sur Android (correctif)** : le bouton « 📷 Prendre une photo » ouvrait la pellicule au lieu de l'appareil photo. Les entrées de capture sont désormais créées statiquement, ce que toutes les WebView Android respectent
- **Accords mets/vin : plus de 1000 plats** : la bibliothèque passe à **1011 plats** répartis en 34 catégories (gibier, fromages nommés, poissons par cuisson, fruits, apéritif, cuisines du monde, desserts…), générés avec des profils de vin cohérents. Le nombre exact est affiché dans l'onglet Accords. La recherche libre et le renfort IA restent disponibles

### [6.8.1] — 2026-06
Correctif de versioning.

- **Version affichée** : `manifest.json` était resté en retard sur le tag de release, la page Appareils de HA affichait une version différente de HACS (merci @chris94440 pour le signalement, issue #7). Ajouté à la checklist de publication

### [6.8.0] — 2026-06
Correction de la vue 3D et appareil photo direct sur mobile.

- **Vue 3D après un changement de vue Lovelace (fond noir)** : la carte remontait un fond noir au retour d'une subview, car la vue 3D était démontée au détachement sans jamais être reconstruite au retour. La carte détecte désormais son ré-attachement, se réabonne aux mises à jour et remonte la vue 3D automatiquement (merci @mrgrlscz pour le signalement)
- **Appareil photo direct sur mobile** : sur téléphone, le scan d'étiquette propose désormais « 📷 Prendre une photo » (ouvre directement l'appareil photo) ou « 🖼️ Galerie ». Le bloc photo du formulaire offre les deux mêmes boutons. Sur ordinateur, comportement inchangé (merci @chris94440 pour la suggestion)
- **Fiabilisation** : désabonnements nettoyés au détachement (plus de doublons), montage 3D annulé si la carte est détachée pendant le chargement, écouteur de pointeur attaché une seule fois

---

## ❤️ Soutenir le projet

Millésime est gratuit et open source. Si l'intégration vous plaît, vous pouvez [**offrir un verre de vin** 🍷](https://paypal.me/Redsklns).

---

## 🙏 Crédits

Icônes des boutons (tire-bouchon, bouteille, bouchon, nœud papillon, grappe, verre) : [game-icons.net](https://game-icons.net) — créées par **Delapouite** et **Lorc**, licence [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).

## 📄 Licence

Projet open source — voir le fichier [LICENSE](LICENSE).
