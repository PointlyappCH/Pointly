# Pointly

Planning & pointage d'équipe pour PME.

## Stack
- React + Vite (frontend)
- Supabase (base de données, auth, realtime)
- Vercel (hébergement)

## Architecture du code

```
api/            Fonctions serverless Vercel (keepalive Supabase)
public/         Manifest PWA, icônes
src/
  App.jsx       Routes + protection par rôle (admin, moderator, employee, fiduciary)
  hooks/        useAuth : session, profil, entreprise, rôles
  lib/          Logique partagée, sans interface
    supabase.js   client Supabase (clé publique uniquement)
    format.js     affichage : initiales, heures, horodatages  ← une seule définition
    time.js       calculs de temps de travail / pauses
    offline.js    file d'attente hors réseau
    fuel.js       calculs carburant / citernes
    contract.js   règles de contrat
    backup.js     sauvegarde
  components/   Briques réutilisables (chat, carburant, cockpit, carte…)
  pages/
    admin/        écrans admin + modérateur
    employee/     écrans employé
```

Règles du projet :
- **Aucun secret dans le code** : seule la clé *anon* publique est utilisée. La clé `service_role` ne va jamais côté client ; les actions sensibles passent par des fonctions serveur.
- **La sécurité est dans la base** (RLS Supabase), pas dans l'interface : cacher un bouton ne protège pas.
- **Une fonction d'affichage = un seul endroit** (`lib/format.js`). Ne pas recopier `mkIni`, `fmtTime`… dans les pages.
- Heures officielles (`net_hours`) calculées par la base ; `lib/time.js` ne sert qu'à l'affichage en direct.
- Variables d'environnement : copier `.env.example` en `.env`.
- Le fichier `supabase_schema.sql` est le schéma de départ ; la base réelle a évolué (fonctions, secteurs, carburant). À régénérer avant tout nouveau déploiement from scratch.

## Setup

### 1. Base de données Supabase
1. Va sur supabase.com → ton projet
2. SQL Editor → colle le contenu de `supabase_schema.sql` → Run

### 2. Variables d'environnement
Crée un fichier `.env` à la racine :
```
VITE_SUPABASE_URL=https://ton-projet.supabase.co
VITE_SUPABASE_ANON_KEY=ta-clé-anon
```

### 3. Développement local
```bash
npm install
npm run dev
```

### 4. Déploiement Vercel
1. Push le code sur GitHub
2. Vercel → New Project → Import depuis GitHub
3. Ajouter les variables d'environnement dans Vercel :
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
4. Deploy

## Structure
```
src/
  hooks/useAuth.jsx     — authentification + profils
  lib/supabase.js       — client Supabase
  pages/
    Login.jsx
    Register.jsx
    admin/              — dashboard patron
    employee/           — app employé
  index.css             — design system complet
```
