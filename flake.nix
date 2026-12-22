{
  description = "TypeDown native Markdown editor";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs =
    { self, nixpkgs }:
    let
      inherit (nixpkgs) lib;
      linux = [
        "x86_64-linux"
        "aarch64-linux"
      ];
      systems = linux ++ [
        "aarch64-darwin"
      ];
      forSystems =
        targets: f:
        lib.genAttrs targets (
          system:
          let
            pkgs = nixpkgs.legacyPackages.${system};
            nsh = pkgs.callPackage ./nix/nsh.nix { };
            tools = {
              nativeBuildInputs = [
                pkgs.nodejs-slim_24.out
                nsh
              ];
              TYPEDOWN_NSH = "${nsh}/bin/nsh";
              NSH_TSC = lib.getExe pkgs.typescript_7;
              NSH_LLD = "${pkgs.lld}/bin/lld";
            };
          in
          f pkgs tools
        );
    in
    {
      devShells = forSystems systems (
        pkgs: tools: {
          default = pkgs.mkShellNoCC (
            tools
            // {
              packages = lib.optional pkgs.stdenv.hostPlatform.isLinux pkgs.xvfb;
            }
          );
        }
      );

      packages = forSystems linux (
        pkgs: tools: rec {
          default = typedown;
          typedown = pkgs.callPackage ./nix/typedown.nix {
            inherit tools;
            platforms = linux;
          };
        }
      );

      checks = forSystems systems (
        pkgs: tools:
        let
          checkTools =
            tools
            // lib.optionalAttrs pkgs.stdenv.hostPlatform.isLinux {
              FONTCONFIG_FILE = pkgs.makeFontsConf {
                fontDirectories = [
                  pkgs.dejavu_fonts
                  pkgs.noto-fonts-cjk-sans
                ];
              };
            };
        in
        {
          headless = pkgs.runCommand "typedown-check" checkTools ''
            export HOME="$TMPDIR"
            cp -r ${self} source
            chmod -R u+w source
            cd source
            node scripts/nsh.mjs check
            touch "$out"
          '';
        }
        // lib.optionalAttrs pkgs.stdenv.hostPlatform.isLinux {
          inherit (self.packages.${pkgs.stdenv.hostPlatform.system}) typedown;
        }
      );
    };
}
