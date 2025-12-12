# shell.nix
{ pkgs ? import <nixpkgs> { } }:

pkgs.mkShell {
  buildInputs = with pkgs; [
    uv
    yarn
  ];

  # 可选：设置环境变量或 shell 钩子
  shellHook = ''
    echo "进入包含 uv 和 yarn 的开发环境"
    uv --version
    yarn --version
  '';
}