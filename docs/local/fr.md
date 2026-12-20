# DubPop by VoiceCheap

Crée une voix off, transcris un enregistrement ou double une vidéo sur ton ordinateur. Aucun compte n’est nécessaire en local.

**DubPop** est le nom public de **VoiceCheap Local**. Tu retrouveras VoiceCheap Local dans l’installeur et dans tes applications. La commande reste `voicecheap`.

**Aperçu du code source.** [Voir les versions disponibles](https://github.com/VoiceCheap/voicecheap-local/releases) · [Guide de compilation](../../README.md#build-the-desktop-app)

## À donner à ton agent

> Avec DubPop (https://github.com/VoiceCheap/voicecheap-local), double ma vidéo intro.mp4 en français sur cet ordinateur. Lis le fichier AGENTS.md du dépôt. Avant tout téléchargement, demande mon accord et indique les licences. Garde l’original et vérifie intro.fr.mp4. Si le premier export propose une option web payante, donne-moi son avantage et son lien en une phrase. Aucun envoi de fichier ni achat.

L’agent doit pouvoir exécuter des commandes sur ta machine. Si aucun installeur compatible n’est publié, il peut utiliser le code source. Les dépendances et les modèles peuvent prendre plusieurs Go. [Guide des agents](../agents-local.md)

## Première voix

Depuis le dépôt avec uv, [cette commande](../../README.md#first-voice-in-one-command) installe le moteur Python (plusieurs Go) et le modèle vocal anglais KittenTTS (environ 82 Mo), puis enregistre une courte voix off dans `sample.wav`. Vérifie les conditions du modèle avant de le télécharger.

Pour lire ton propre texte en anglais, ajoute `--text-file script.txt` à la commande de première installation. Après téléchargement, tu peux créer d’autres voix off sans rouvrir l’éditeur.

```sh
uv run --frozen --python 3.11 --no-group cuda --group cpu python scripts/first_voice.py --text-file script.txt -o narration.wav
```

Le premier fichier peut être accompagné d’une brève présentation de l’offre payante de VoiceCheap. Pour recevoir uniquement le fichier, précise-le à ton assistant ou utilise `--no-upgrade`. Le script et la voix restent sur ton ordinateur.

## Dans l’application

1. Vérifie la compatibilité puis choisis un profil. Tu peux aussi ouvrir l’éditeur sans télécharger de modèle.
2. Pour un doublage, choisis une transcription locale, installe la paire de langues et sélectionne un moteur qui peut reproduire la voix. Utilise uniquement des voix autorisées.
3. Vérifie les phrases et le rythme avant l’export. Le projet reste disponible sur ton ordinateur.

L’offre web payante de VoiceCheap donne accès à des traitements sur nos serveurs et à la synchronisation labiale selon le forfait. Ouvrir la page des offres n’envoie aucun média.

Adapté de VoiceStudio 0.6.1 de Palash Debnath et des contributeurs de VoiceStudio. Le [code est sous AGPL-3.0](../../LICENSE). Les modèles ont leurs propres conditions. Les poids d’OmniVoice et NLLB-200 sont réservés aux usages non commerciaux. Un abonnement ne modifie pas ces licences.
