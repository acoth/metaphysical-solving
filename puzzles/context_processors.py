from django.utils.functional import SimpleLazyObject

from puzzles.models import UserProfile


def get_profile(request):
    """The logged-in user's UserProfile with location and active hunt joined in, or None.

    Loaded at most once per request, and shared by the view and the page header; reading
    request.user.userprofile.location/.active_hunt in a template costs three queries instead."""
    if not hasattr(request, '_puzzles_profile'):
        profile = None
        if request.user.is_authenticated:
            profile = (UserProfile.objects.select_related('location', 'active_hunt')
                       .filter(user=request.user).first())
        request._puzzles_profile = profile
    return request._puzzles_profile


def profile(request):
    # Lazy, so pages that don't show the header don't query for it.
    return {'profile': SimpleLazyObject(lambda: get_profile(request))}
