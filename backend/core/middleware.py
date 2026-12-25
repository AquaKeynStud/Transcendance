from django.urls import Resolver404, resolve


class OptionalApiSlashMiddleware:
    """
    Le front appelle `/api/v1/auth/login`, les routes Django finissent par `/`.
    Django ne peut pas rediriger un POST sans perdre le corps : sous `/api/`, on
    ajoute le `/` manquant avant le routage, sans redirection.
    """

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        path = request.path_info
        if path.startswith('/api/') and not path.endswith('/') and not _matches(path):
            if _matches(f'{path}/'):
                request.path_info = f'{path}/'
                request.path = f'{request.path}/'
        return self.get_response(request)


def _matches(path):
    try:
        resolve(path)
    except Resolver404:
        return False
    return True
