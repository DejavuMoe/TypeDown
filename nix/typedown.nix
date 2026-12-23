{
  lib,
  stdenv,
  stdenvNoCC,
  gtk4,
  wrapGAppsHook4,
  desktop-file-utils,
  tools,
  platforms,
}:
let
  app = lib.importJSON ../nsh.json;
in
stdenvNoCC.mkDerivation (
  tools
  // {
    pname = "typedown";
    inherit (app) version;
    src = lib.fileset.toSource {
      root = ../.;
      fileset = lib.fileset.unions [
        ../App.tsx
        ../LICENSE
        ../nsh.json
        ../resources
        ../scripts/nsh-release.json
        ../scripts/linux-start.c
        ../scripts/nsh.mjs
        ../src
        ../tsconfig.json
      ];
    };
    nativeBuildInputs = tools.nativeBuildInputs ++ [
      wrapGAppsHook4
      desktop-file-utils
      # Compiles scripts/linux-start.c.
      stdenv.cc
    ];
    buildInputs = [ gtk4 ];

    buildPhase = ''
      runHook preBuild
      export HOME="$TMPDIR"
      node scripts/nsh.mjs package
      runHook postBuild
    '';

    installPhase = ''
      runHook preInstall
      cd dist/linux/TypeDown
      mkdir -p "$out/bin" "$out/lib/typedown"
      cp -r TypeDown nsh "$out/lib/typedown/"
      ln -s "$out/lib/typedown/TypeDown" "$out/bin/typedown"

      id=${app.id}
      substituteInPlace "$id.desktop" --replace-fail "Exec=TypeDown " "Exec=$out/bin/typedown "
      desktop-file-validate "$id.desktop"
      install -Dm644 "$id.desktop" "$out/share/applications/$id.desktop"
      install -Dm644 "$id.png" "$out/share/icons/hicolor/256x256/apps/$id.png"

      # NSH writes the build machine's current date as the release date.
      sed -i -E 's/ date="[0-9-]+"//' "$id.metainfo.xml"
      install -Dm644 "$id.metainfo.xml" "$out/share/metainfo/$id.metainfo.xml"
      runHook postInstall
    '';

    meta = {
      description = "Native Markdown editor";
      homepage = "https://typedown.wz.io";
      license = lib.licenses.mit;
      mainProgram = "typedown";
      inherit platforms;
    };
  }
)
