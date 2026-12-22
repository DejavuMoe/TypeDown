{
  lib,
  stdenv,
  stdenvNoCC,
  fetchurl,
  patchelf,
  cairo,
  fontconfig,
  gdk-pixbuf,
  glib,
  graphene,
  gtk4,
  harfbuzz,
  libxtst,
  pango,
  vulkan-loader,
}:
let
  release = lib.importJSON ../scripts/nsh-release.json;
  platform = stdenv.hostPlatform;
  os = if platform.isDarwin then "macos" else "linux";
  arch = if platform.isAarch64 then "arm64" else "x86_64";
  target = "${os}-${arch}";
  libraries = [
    stdenv.cc.cc.lib
    stdenv.cc.libc
    cairo
    fontconfig
    gdk-pixbuf
    glib
    graphene
    gtk4
    harfbuzz
    pango
    vulkan-loader
  ];
  rpath = lib.makeLibraryPath libraries;
  inherit (stdenv.cc.bintools) dynamicLinker;
in
stdenvNoCC.mkDerivation {
  pname = "nsh";
  inherit (release) version;
  src = fetchurl {
    url = "https://github.com/longbridge/nsh/releases/download/v${release.version}/nsh-${target}.tar.gz";
    sha256 = release.hashes.${target};
  };

  dontStrip = true;
  dontPatchELF = true;
  installPhase = ''
    mkdir -p "$out/runtime/${os}"
    cp -r bin "$out/"
    cp runtime/${os}/nsh-${os}-{host,app} "$out/runtime/${os}/"
  ''
  + lib.optionalString platform.isLinux ''
    for exe in "$out/bin/nsh" "$out/runtime/linux"/nsh-linux-{host,app}; do
      ${lib.getExe patchelf} --set-interpreter ${dynamicLinker} --set-rpath "${rpath}" "$exe"
    done
    # The test host loads XTest with dlopen to send keystrokes to GTK inputs.
    ${lib.getExe patchelf} --add-rpath ${lib.getLib libxtst}/lib "$out/runtime/linux/nsh-linux-host"
  '';

  # Install the optional link kit after Nix audits the executables. Its .o files
  # have no RPATH for patchelf to inspect.
  postFixup = ''
    kit=runtime/${os}/nsh-${os}-app.link
    if test -d "$kit"; then
      cp -r "$kit" "$out/$kit"
    fi
  ''
  + lib.optionalString platform.isLinux ''
    # Give the newly linked runner the same loader and libraries as the host.
    rsp="$out/$kit/link.rsp"
    if test -f "$rsp"; then
      cat >> "$rsp" <<'EOF'
    ${lib.concatMapStringsSep "\n" (p: "-L${lib.getLib p}/lib") libraries}
    --dynamic-linker=${dynamicLinker}
    -rpath=${rpath}
    EOF
    fi
  '';
}
