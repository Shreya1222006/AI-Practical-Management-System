#include <iostream>
#include <vector>

using namespace std;

int main() {
    int n = 5;
    vector<int> mahesh(n);

    for (int i = 0; i < mahesh.size(); i++) {
        mahesh[i] = i + 1;
        cout << mahesh[i] << " ";
    }

    cout<<"welcome to our project,bhushan jaware";

    return 0;
}
