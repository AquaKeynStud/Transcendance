# Mode serveur (pas le mode dev) : les secrets sont chiffrés sur le disque et le coffre
# démarre scellé à chaque fois.
storage "file" {
  path = "/vault/file"
}

# HTTP sans TLS : Vault n'est joignable que sur le réseau Docker interne `vault_net`.
listener "tcp" {
  address     = "0.0.0.0:8200"
  tls_disable = true
}

api_addr      = "http://vault:8200"
disable_mlock = true
ui            = false
